import type { Dirent } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import {
  closestIds,
  type GhostCatalog,
  parseCheckReference,
  sliceNodeSection,
} from "#ghost-core";
import { isMissingPathError } from "../internal/fs.js";
import type { LoadedCheck } from "./check-files.js";
import { GHOST_MATERIALS_DIR } from "./constants.js";
import { resolveGhostPackage } from "./ghost-package.js";
import type { LintIssue, LintReport } from "./lint.js";
import {
  lintGhostPackageManifest,
  loadGhostPackage,
} from "./package-loader.js";

/**
 * `validate` for a package: manifest shape, per-node validity, the files the
 * prose names under `materials/`, kind prefixes, and check references.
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
      lintCover(manifest.cover, catalog, issues);
      lintKindNearMisses(catalog, issues);
      lintNodeForPayloads(catalog, issues);
      await lintNamedMaterials(paths.packageDir, catalog, issues);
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

/**
 * A `materials/` path in a node body, in backticks, a link, or plain text.
 * It ends on a path character other than `.`, so a sentence-final period is
 * not part of the path. A trailing `/` names a folder.
 */
const NAMED_MATERIAL_PATTERN = new RegExp(
  `(?<![\\w./-])${GHOST_MATERIALS_DIR}/(?:[\\w.-]*[\\w-]/?)*`,
  "g",
);

export function namedMaterialPaths(body: string): string[] {
  const named = new Set<string>();
  for (const match of body.matchAll(NAMED_MATERIAL_PATTERN)) {
    if (match[0] !== `${GHOST_MATERIALS_DIR}/`) named.add(match[0]);
  }
  return [...named];
}

/**
 * Prose names files by package path. Every named path must exist inside the
 * package's `materials/`, and every file there should be named by some node,
 * directly or by a folder that holds it.
 */
async function lintNamedMaterials(
  packageDir: string,
  catalog: GhostCatalog,
  issues: LintIssue[],
): Promise<void> {
  const materialsRoot = resolve(packageDir, GHOST_MATERIALS_DIR);
  const named = new Set<string>();
  for (const node of catalog.nodes.values()) {
    for (const path of namedMaterialPaths(node.body)) {
      named.add(path);
      const absolute = resolve(packageDir, path);
      const inside =
        absolute === materialsRoot || absolute.startsWith(materialsRoot + sep);
      if (inside && (await pathExists(absolute, path.endsWith("/")))) continue;
      issues.push({
        severity: "error",
        rule: "material-missing",
        message: `\`${path}\` is named in the body but is not in the package`,
        path: `${node.id}.md`,
      });
    }
  }

  for (const file of await listFiles(materialsRoot)) {
    const path = `${GHOST_MATERIALS_DIR}/${relative(materialsRoot, file).split(sep).join("/")}`;
    const isNamed = [...named].some((name) =>
      name.endsWith("/") ? path.startsWith(name) : path === name,
    );
    if (isNamed) continue;
    issues.push({
      severity: "warning",
      rule: "material-unnamed",
      message:
        "no node names this file; name it in the prose that says when to open it, or delete it",
      path,
    });
  }
}

async function pathExists(path: string, directory: boolean): Promise<boolean> {
  try {
    const info = await stat(path);
    return directory ? info.isDirectory() : info.isFile();
  } catch (err) {
    if (isMissingPathError(err)) return false;
    throw err;
  }
}

async function listFiles(dir: string): Promise<string[]> {
  let entries: Dirent[];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (err) {
    if (isMissingPathError(err)) return [];
    throw err;
  }
  const files: string[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await listFiles(full)));
    else if (entry.isFile()) files.push(full);
  }
  return files.sort();
}

function lintCheckReferences(
  catalog: GhostCatalog,
  checks: Map<string, LoadedCheck>,
  issues: LintIssue[],
): void {
  for (const check of checks.values()) {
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
