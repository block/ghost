import { readFile } from "node:fs/promises";
import { relative, resolve } from "node:path";
import {
  closestIds,
  type GhostCatalog,
  listBundledMaterialFiles,
  materialLocatorClaimsPath,
  parseCheckReference,
  resolveLocalMaterialFile,
  sliceNodeSection,
} from "#ghost-core";
import { isMissingPathError } from "../internal/fs.js";
import type { LoadedCheck } from "./check-files.js";
import { GHOST_GLOSSARY_FILENAME, GHOST_MATERIALS_DIR } from "./constants.js";
import {
  type GhostPackagePaths,
  resolveGhostPackage,
} from "./ghost-package.js";
import type { LintIssue, LintReport } from "./lint.js";
import {
  lintGhostPackageManifest,
  loadGhostPackage,
} from "./package-loader.js";
import { resolveGitRoot } from "./package-paths.js";

/**
 * `validate` for a package: artifact shape, per-node validity, materials, and
 * check references. Kinds are filename prefixes with no declaration. The catalog is flat;
 * loading collects malformed nodes so they can be surfaced as structured issues.
 */
export async function lintGhostPackage(
  dirArg: string | undefined,
  cwd = process.cwd(),
): Promise<LintReport> {
  const paths = resolveGhostPackage(dirArg, cwd);
  const issues: LintIssue[] = [];

  const manifestRaw = await readRequired(
    paths.manifest,
    "manifest.yml",
    issues,
  );

  if (manifestRaw !== undefined) {
    // shape pass: manifest well-formed.
    const beforeManifestErrors = issues.filter(
      (issue) => issue.severity === "error",
    ).length;
    lintGhostPackageManifest(manifestRaw, issues);
    const manifestHasErrors =
      issues.filter((issue) => issue.severity === "error").length >
      beforeManifestErrors;
    if (manifestHasErrors) return finalize(issues);
    // catalog pass: load + validate the node catalog.
    try {
      const { manifest, catalog, checks, invalid, invalidChecks } =
        await loadGhostPackage(paths);
      // node pass: a node that failed its own schema was skipped while loading
      // the catalog; surface it here so a malformed node is loud, not silent.
      issues.push(
        ...invalid.map((entry) => ({
          severity: "error" as const,
          rule: "node-invalid",
          message: entry.message,
          path: entry.file,
        })),
      );
      issues.push(
        ...invalidChecks.map((entry) => ({
          severity: "error" as const,
          rule: "check-invalid",
          message: entry.message,
          path: entry.file,
        })),
      );
      await lintRetiredGlossary(paths.glossary, issues);
      lintCover(manifest.cover, catalog, issues);
      lintKindNearMisses(catalog, issues);
      lintNodeForPayloads(catalog, issues);
      lintRetiredSkeletons(catalog, issues);
      await lintMaterialLocators(paths, catalog, issues, cwd);
      lintCheckReferences(catalog, checks, issues);
    } catch (err) {
      issues.push({
        severity: "error",
        rule: "package-catalog-invalid",
        message: err instanceof Error ? err.message : String(err),
        path: ".ghost",
      });
    }
  }

  return finalize(issues);
}

/** The glossary schema is retired; a leftover file would otherwise sit unread. */
async function lintRetiredGlossary(
  glossaryPath: string,
  issues: LintIssue[],
): Promise<void> {
  try {
    await readFile(glossaryPath, "utf-8");
  } catch (err) {
    if (isMissingPathError(err)) return;
    throw err;
  }
  issues.push({
    severity: "error",
    rule: "glossary-retired",
    message: `${GHOST_GLOSSARY_FILENAME} is no longer read. Kinds are filename prefixes with no declaration; move any rule about which guidance wins into the cover, then delete the file.`,
    path: GHOST_GLOSSARY_FILENAME,
  });
}

function lintCover(
  coverId: string | undefined,
  catalog: GhostCatalog,
  issues: LintIssue[],
): void {
  if (coverId === undefined) {
    issues.push({
      severity: "warning",
      rule: "cover-undeclared",
      message:
        'no cover declared in manifest.yml — ghost packages steer better with one node guaranteed in context; add "cover: <node-id>"',
      path: "manifest.yml.cover",
    });
    return;
  }

  const cover = catalog.nodes.get(coverId);
  if (cover === undefined) {
    issues.push({
      severity: "error",
      rule: "cover-missing",
      message: `manifest cover "${coverId}" does not match any node`,
      path: "manifest.yml.cover",
    });
    return;
  }

  if (!/^##[ \t]+If no guidance applies[ \t]*$/im.test(cover.body)) {
    issues.push({
      severity: "warning",
      rule: "cover-no-guidance-policy-missing",
      message:
        'cover has no "## If no guidance applies" section; add the continuation or escalation rule for uncovered decisions',
      path: `${coverId}.md`,
    });
  }

  const bytes = Buffer.byteLength(cover.body, "utf-8");
  if (bytes > 1500) {
    issues.push({
      severity: "warning",
      rule: "cover-oversized",
      message: `cover node "${coverId}" body is ${bytes} bytes — the cover is a one-screen budget; element-scoped rules belong in foundation chapters`,
      path: `${coverId}.md`,
    });
  }
}

/**
 * Kinds are undeclared filename prefixes, so a typo creates a new kind. Flag a
 * prefix that only one node uses when it sits close to a prefix several nodes
 * share (`foundaton.type` beside `foundation.*`). A deliberate single-node
 * kind far from every other prefix stays quiet.
 */
function lintKindNearMisses(catalog: GhostCatalog, issues: LintIssue[]): void {
  const counts = new Map<string, number>();
  for (const node of catalog.nodes.values()) {
    if (node.kind === undefined) continue;
    counts.set(node.kind, (counts.get(node.kind) ?? 0) + 1);
  }
  const shared = [...counts]
    .filter(([, count]) => count > 1)
    .map(([kind]) => kind);
  for (const node of catalog.nodes.values()) {
    if (node.kind === undefined || counts.get(node.kind) !== 1) continue;
    const suggestion = closestIds(node.kind, shared, 1)[0];
    if (suggestion === undefined) continue;
    issues.push({
      severity: "warning",
      rule: "kind-near-miss",
      message: `Kind prefix \`${node.kind}\` is used by this node only and is close to \`${suggestion}\`. Rename the file if it is a typo.`,
      path: `${node.id}.md`,
    });
  }
}

/**
 * `for` is a node's entire retrieval payload: `gather` lists it as the text
 * the agent selects against. A node without one renders as a bare id and
 * cannot show when it applies, so `validate` makes that loud.
 */
function lintNodeForPayloads(catalog: GhostCatalog, issues: LintIssue[]): void {
  for (const node of catalog.nodes.values()) {
    if (node.for !== undefined && node.for.trim().length > 0) {
      continue;
    }
    issues.push({
      severity: "warning",
      rule: "node-for-missing",
      message:
        "node has no `for`, so `gather` lists it as a bare id without applicability context; add one line naming the situation or activity this guidance is for",
      path: `${node.id}.md`,
    });
  }
}

const SKELETON_HEADING = /^##[ \t]+Skeleton[ \t]*$/im;

/** `## Skeleton` sections are retired; a starting structure is a material file. */
function lintRetiredSkeletons(
  catalog: GhostCatalog,
  issues: LintIssue[],
): void {
  for (const node of catalog.nodes.values()) {
    if (!SKELETON_HEADING.test(node.body)) continue;
    issues.push({
      severity: "error",
      rule: "skeleton-retired",
      message:
        "`## Skeleton` sections are retired; move the structure into a file under materials/, list it in `materials`, and name it in the body",
      path: `${node.id}.md`,
    });
  }
}

async function lintMaterialLocators(
  paths: GhostPackagePaths,
  catalog: GhostCatalog,
  issues: LintIssue[],
  cwd: string,
): Promise<void> {
  const repoRoot = await resolveGitRoot(cwd);
  const options = {
    repoRoot,
    packageDir: paths.packageDir,
    materialsDir: GHOST_MATERIALS_DIR,
  };

  const claimedLocators: string[] = [];
  for (const node of catalog.nodes.values()) {
    for (const locator of node.materials ?? []) {
      claimedLocators.push(locator);
      if (!bodyNamesMaterial(node.body, locator)) {
        issues.push({
          severity: "error",
          rule: "material-unnamed",
          message: `material '${locator}' is listed but the body never names it; say in prose when to open it, or drop it from \`materials\``,
          path: `${node.id}.md.materials`,
        });
      }
      const resolved = await resolveLocalMaterialFile(locator, options);
      if (resolved.match !== undefined) continue;
      issues.push({
        severity: "warning",
        rule: "material-locator-dead",
        message: `material locator '${locator}' matches no local files`,
        path: `${node.id}.md.materials`,
      });
    }
  }

  const bundledFiles = await listBundledMaterialFiles(options);
  for (const file of bundledFiles) {
    const claimed = claimedLocators.some((locator) =>
      materialLocatorClaimsPath(locator, file, options),
    );
    if (claimed) continue;
    issues.push({
      severity: "warning",
      rule: "material-orphaned",
      message:
        "bundled material is not claimed by any node `materials` locator",
      path: toPackageRelative(file, repoRoot, paths.packageDir),
    });
  }
}

/**
 * The body names a material by its listed path, its file name, or its folder
 * (`materials/fonts/`), so a set of one kind of file can be named once. The
 * package's `materials/` root alone does not count.
 */
function bodyNamesMaterial(body: string, locator: string): boolean {
  const normalized = locator.replace(/\\/g, "/");
  const slash = normalized.lastIndexOf("/");
  const basename = normalized.slice(slash + 1);
  const folder = slash > 0 ? normalized.slice(0, slash + 1) : undefined;
  return (
    body.includes(normalized) ||
    body.includes(basename) ||
    (folder !== undefined &&
      folder !== `${GHOST_MATERIALS_DIR}/` &&
      body.includes(folder))
  );
}

function toPackageRelative(
  repoRelativePath: string,
  repoRoot: string,
  packageDir: string,
): string {
  const packageRelative = relative(
    packageDir,
    resolve(repoRoot, repoRelativePath),
  )
    .replace(/\\/g, "/")
    .replace(/^\.\//, "");
  return packageRelative.startsWith("../") ? repoRelativePath : packageRelative;
}

function lintCheckReferences(
  catalog: GhostCatalog,
  checks: Map<string, LoadedCheck>,
  issues: LintIssue[],
): void {
  for (const check of checks.values()) {
    if (check.usesDeprecatedSource) {
      issues.push({
        severity: "warning",
        rule: "check-source-deprecated",
        message:
          "`source` is deprecated; replace it with `references:\n  - <node-id>`",
        path: `checks/${check.id}.md.source`,
      });
    }
    for (const raw of check.references) {
      const parsed = parseCheckReference(raw);
      if (parsed === null) {
        issues.push({
          severity: "error",
          rule: "check-reference-malformed",
          message: `check reference '${raw}' is not a node id with optional '> Heading' anchor`,
          path: `checks/${check.id}.md.references`,
        });
        continue;
      }
      const node = catalog.nodes.get(parsed.nodeId);
      if (node === undefined) {
        issues.push({
          severity: "warning",
          rule: "check-reference-unresolved",
          message: `check reference '${raw}' does not resolve to a ghost package node — if you pruned this rule from the node, delete its paired flag in the check too`,
          path: `checks/${check.id}.md.references`,
        });
        continue;
      }
      if (
        parsed.heading !== undefined &&
        sliceNodeSection(node.body, parsed.heading) === null
      ) {
        issues.push({
          severity: "warning",
          rule: "check-reference-heading-missing",
          message: `check reference '${raw}' names a heading that was not found — if you pruned this rule from the node, delete its paired flag in the check too`,
          path: `checks/${check.id}.md.references`,
        });
      }
    }
  }
}

async function readRequired(
  path: string,
  label: string,
  issues: LintIssue[],
): Promise<string | undefined> {
  try {
    return await readFile(path, "utf-8");
  } catch {
    issues.push({
      severity: "error",
      rule: "package-artifact-missing",
      message: `ghost package is missing ${label}.`,
      path: label,
    });
    return undefined;
  }
}

function finalize(issues: LintIssue[]): LintReport {
  return {
    issues,
    errors: issues.filter((issue) => issue.severity === "error").length,
    warnings: issues.filter((issue) => issue.severity === "warning").length,
    info: issues.filter((issue) => issue.severity === "info").length,
  };
}
