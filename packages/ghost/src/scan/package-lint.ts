import { readFile } from "node:fs/promises";
import { relative, resolve } from "node:path";
import {
  classifyMaterialLocator,
  closestIds,
  extractSkeletonSections,
  type GhostCatalog,
  listBundledMaterialFiles,
  materialLocator,
  materialLocatorClaimsPath,
  parseCheckReference,
  parseGlossary,
  resolveLocalMaterialFile,
  sliceNodeSection,
} from "#ghost-core";
import { isMissingPathError } from "../internal/fs.js";
import { CascadeGraphError, fallbackPolicy, materialRoot } from "./cascade.js";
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
 * `validate` for a package: artifact shape, per-node validity, and the
 * deterministic kind-prefix lint enabled by glossary.md. The catalog is flat;
 * loading collects malformed nodes so they can be surfaced as structured issues.
 */
export async function lintGhostPackage(
  dirArg: string | undefined,
  cwd = process.cwd(),
  universalDir?: string,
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
      const universalPaths =
        universalDir === undefined
          ? undefined
          : resolveGhostPackage(universalDir, cwd);
      const { manifest, catalog, checks, invalid, invalidChecks, cascade } =
        await loadGhostPackage(paths, universalPaths);
      if (cascade?.versionWarning)
        issues.push({
          severity: "warning",
          rule: cascade.versionWarning.code,
          message: cascade.versionWarning.message,
          path: "manifest.yml.universal",
        });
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
      await lintGlossary(paths.glossary, issues);
      if (universalPaths) {
        await lintGlossary(
          universalPaths.glossary,
          issues,
          universalPaths.glossary,
        );
      }
      if (!cascade) {
        lintCover(manifest.cover, catalog, issues);
        await lintKindPrefixes(paths, catalog, issues);
      }
      lintNodeForPayloads(catalog, issues);
      lintSkeletonSections(catalog, issues);
      const universalIds = new Set(cascade?.universalNodeIds);
      const local = {
        nodes: new Map(
          [...catalog.nodes].filter(([id]) => !universalIds.has(id)),
        ),
      };
      const repoRoot = await resolveGitRoot(cwd);
      await lintMaterialLocators(
        paths,
        local,
        issues,
        cascade ? materialRoot(paths.packageDir, repoRoot) : repoRoot,
      );
      if (universalPaths) {
        const nodes = new Map(
          [...catalog.nodes].filter(([id]) => universalIds.has(id)),
        );
        await lintMaterialLocators(
          universalPaths,
          { nodes },
          issues,
          materialRoot(universalPaths.packageDir, repoRoot),
        );
      }
      lintCheckReferences(catalog, checks, issues);
    } catch (err) {
      const messages =
        err instanceof CascadeGraphError
          ? err.issues
          : [err instanceof Error ? err.message : String(err)];
      for (const message of messages) {
        issues.push({
          severity: "error",
          rule: "package-catalog-invalid",
          message,
          path: ".ghost",
        });
      }
    }
  }

  return finalize(issues);
}

async function lintGlossary(
  glossaryPath: string,
  issues: LintIssue[],
  issuePath = GHOST_GLOSSARY_FILENAME,
): Promise<void> {
  let raw: string;
  try {
    raw = await readFile(glossaryPath, "utf-8");
  } catch (err) {
    if (isMissingPathError(err)) return;
    throw err;
  }

  let errors: string[];
  try {
    errors = parseGlossary(raw).errors;
  } catch (err) {
    // Preserve the primary glossary's existing invalid-YAML diagnostic.
    if (issuePath === GHOST_GLOSSARY_FILENAME) throw err;
    errors = [err instanceof Error ? err.message : String(err)];
  }
  issues.push(
    ...errors.map((message) => ({
      severity: "error" as const,
      rule: "glossary-invalid",
      message,
      path: issuePath,
    })),
  );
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

  if (!fallbackPolicy(cover.body, { legacy: true })) {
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

async function lintKindPrefixes(
  paths: GhostPackagePaths,
  catalog: GhostCatalog,
  issues: LintIssue[],
): Promise<void> {
  const declaredKinds = await readDeclaredGlossaryKinds(paths.glossary);
  if (declaredKinds === undefined) return;

  const declared = new Set(declaredKinds);
  for (const node of catalog.nodes.values()) {
    if (node.kind === undefined || declared.has(node.kind)) continue;

    const suggestions = closestIds(node.kind, declaredKinds, 1);
    const suggestion = suggestions[0];
    issues.push({
      severity: "warning",
      rule: "kind-undeclared",
      message:
        `Kind prefix \`${node.kind}\` is not declared in ${GHOST_GLOSSARY_FILENAME}.` +
        (suggestion === undefined
          ? " Drop the prefix if this node has no kind."
          : ` Did you mean \`${suggestion}\`? Drop the prefix if this node has no kind.`),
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

function lintSkeletonSections(
  catalog: GhostCatalog,
  issues: LintIssue[],
): void {
  for (const node of catalog.nodes.values()) {
    const sections = extractSkeletonSections(node.body);
    for (const section of sections) {
      if (section.fences.length === 1) continue;
      issues.push({
        severity: "warning",
        rule: "skeleton-fence-count",
        message:
          "## Skeleton section should contain exactly one fenced block; pull will emit all found skeleton fences",
        path: `${node.id}.md`,
      });
    }
  }
}

async function lintMaterialLocators(
  paths: GhostPackagePaths,
  catalog: GhostCatalog,
  issues: LintIssue[],
  repoRoot: string,
): Promise<void> {
  const options = {
    repoRoot,
    packageDir: paths.packageDir,
    materialsDir: GHOST_MATERIALS_DIR,
  };

  const claimedLocators: string[] = [];
  for (const node of catalog.nodes.values()) {
    for (const material of node.materials ?? []) {
      const locator = materialLocator(material);
      if (classifyMaterialLocator(locator).kind === "url") continue;
      claimedLocators.push(locator);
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

async function readDeclaredGlossaryKinds(
  glossaryPath: string,
): Promise<string[] | undefined> {
  let raw: string;
  try {
    raw = await readFile(glossaryPath, "utf-8");
  } catch (err) {
    if (isMissingPathError(err)) return undefined;
    throw err;
  }

  const result = parseGlossary(raw);
  if (result.glossary === null) return [];
  return result.glossary.frontmatter.kinds.map((kind) => kind.name);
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
