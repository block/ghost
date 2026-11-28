import { readdir, realpath, stat } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import type { GhostMaterial } from "./materials.js";

export type MaterialTier = "bundled" | "referenced";

/**
 * A node's material resolved to a repo-relative path. ghost never reads or
 * pastes material contents into a pull; the agent opens the file when the
 * node's prose says the task needs it.
 */
export interface ResolvedMaterial {
  locator: string;
  tier: MaterialTier;
  /** Repo-relative path: the real file when it resolved, else the declared path. */
  path: string;
  contentKind: "text" | "image" | "binary";
  /** Present when the file is missing or unreadable. */
  unavailable?: string;
}

export interface MaterialTransportOptions {
  repoRoot: string;
  packageDir: string;
  materialsDir?: string;
}

export interface ResolvedLocalMaterialFile {
  locator: string;
  tier: MaterialTier;
  pattern: string;
  match?: { absolutePath: string; repoRelativePath: string };
}

export interface MaterialMimeInfo {
  mime: string;
  contentKind: "text" | "image" | "binary";
}

const DEFAULT_MATERIALS_DIR = "materials";

export async function resolveMaterials(
  declarations: readonly GhostMaterial[] | undefined,
  options: MaterialTransportOptions,
): Promise<ResolvedMaterial[]> {
  return Promise.all(
    (declarations ?? []).map((locator) => resolveMaterial(locator, options)),
  );
}

async function resolveMaterial(
  locator: string,
  options: MaterialTransportOptions,
): Promise<ResolvedMaterial> {
  const resolved = await resolveLocalMaterialFile(locator, options);
  // A lexical path that climbs out of the repo means the package and repo
  // roots are spelled differently (a symlinked temp dir); show the declared
  // path rather than a meaningless `../..` chain.
  const lexicalPath = resolved.pattern.startsWith("../")
    ? normalizePath(locator)
    : resolved.pattern;
  const lexical = {
    locator,
    tier: resolved.tier,
    path: lexicalPath,
    contentKind: inferMaterialMime(lexicalPath).contentKind,
  };
  if (resolved.match === undefined) {
    return { ...lexical, unavailable: "matched no local file" };
  }
  try {
    const contained = await resolveContainedRealFile(
      resolved.match.absolutePath,
      options.repoRoot,
    );
    if (contained === null) {
      return { ...lexical, unavailable: "resolved path escapes the repo" };
    }
    return {
      locator,
      tier: await effectiveLocalMaterialTier(
        resolved.tier,
        contained.realPath,
        options,
      ),
      path: contained.repoRelativePath,
      contentKind: inferMaterialMime(contained.repoRelativePath).contentKind,
    };
  } catch {
    return { ...lexical, unavailable: "file could not be resolved" };
  }
}

export async function resolveLocalMaterialFile(
  locator: string,
  options: MaterialTransportOptions,
): Promise<ResolvedLocalMaterialFile> {
  const resolved = resolveLocalMaterialLocator(locator, options);
  const absolutePath = resolve(options.repoRoot, resolved.pattern);
  try {
    const s = await stat(absolutePath);
    return {
      locator,
      tier: resolved.tier,
      pattern: resolved.pattern,
      ...(s.isFile()
        ? { match: { absolutePath, repoRelativePath: resolved.pattern } }
        : {}),
    };
  } catch {
    return { locator, tier: resolved.tier, pattern: resolved.pattern };
  }
}

export async function listBundledMaterialFiles(
  options: MaterialTransportOptions,
): Promise<string[]> {
  const materialsDir = options.materialsDir ?? DEFAULT_MATERIALS_DIR;
  const bundledDir = join(options.packageDir, materialsDir);
  const files: Array<{ absolutePath: string; repoRelativePath: string }> = [];
  await walkFiles(bundledDir, options.repoRoot, files);
  return files.map((file) => file.repoRelativePath).sort();
}

export function materialLocatorClaimsPath(
  locator: string,
  repoRelativePath: string,
  options: MaterialTransportOptions,
): boolean {
  const resolved = resolveLocalMaterialLocator(locator, options);
  return resolved.pattern === normalizePath(repoRelativePath);
}

export function resolveLocalMaterialLocator(
  locator: string,
  options: MaterialTransportOptions,
): {
  tier: MaterialTier;
  pattern: string;
} {
  const materialsDir = options.materialsDir ?? DEFAULT_MATERIALS_DIR;
  const normalized = normalizePath(locator);
  const packageMaterialsDir = resolve(options.packageDir, materialsDir);
  const packageRelative =
    normalized === materialsDir || normalized.startsWith(`${materialsDir}/`);
  const pattern = packageRelative
    ? toRepoRelative(resolve(options.packageDir, normalized), options.repoRoot)
    : normalized;
  const absolutePattern = resolve(options.repoRoot, pattern);
  const tier =
    packageRelative || isInsideOrEqual(absolutePattern, packageMaterialsDir)
      ? "bundled"
      : "referenced";
  return { tier, pattern };
}

async function walkFiles(
  dir: string,
  repoRoot: string,
  files: Array<{ absolutePath: string; repoRelativePath: string }>,
): Promise<void> {
  let entries: Array<{
    name: string;
    isDirectory: () => boolean;
    isFile: () => boolean;
  }>;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name === ".git") continue;
    const absolutePath = join(dir, entry.name);
    if (entry.isDirectory()) {
      await walkFiles(absolutePath, repoRoot, files);
      continue;
    }
    if (!entry.isFile()) continue;
    files.push({
      absolutePath,
      repoRelativePath: toRepoRelative(absolutePath, repoRoot),
    });
  }
}

function toRepoRelative(path: string, repoRoot: string): string {
  const rel = relative(repoRoot, path);
  return normalizePath(rel === "" ? "." : rel);
}

/** Normalize a repo-relative path: forward slashes, no leading `./`. */
function normalizePath(p: string): string {
  return p.replace(/\\/g, "/").replace(/^\.\//, "");
}

export async function resolveContainedRealFile(
  absolutePath: string,
  repoRoot: string,
): Promise<{ realPath: string; repoRelativePath: string } | null> {
  const realRepoRoot = await realpath(repoRoot);
  const realPath = await realpath(absolutePath);
  if (!isInsideOrEqual(realPath, realRepoRoot)) return null;

  return {
    realPath,
    repoRelativePath: toRepoRelative(realPath, realRepoRoot),
  };
}

/** Tighten lexical bundled access against the real materials root; never promote a reference. */
export async function effectiveLocalMaterialTier(
  lexicalTier: MaterialTier,
  realPath: string,
  options: MaterialTransportOptions,
): Promise<MaterialTier> {
  if (lexicalTier === "referenced") return "referenced";

  const materialsDir = options.materialsDir ?? DEFAULT_MATERIALS_DIR;
  const realPackageMaterialsDir = await realpath(
    resolve(options.packageDir, materialsDir),
  );
  return isInsideOrEqual(realPath, realPackageMaterialsDir)
    ? "bundled"
    : "referenced";
}

export function inferMaterialMime(path: string): MaterialMimeInfo {
  const lower = path.toLowerCase();
  let mime = "application/octet-stream";
  if (lower.endsWith(".png")) mime = "image/png";
  else if (lower.endsWith(".jpg") || lower.endsWith(".jpeg"))
    mime = "image/jpeg";
  else if (lower.endsWith(".gif")) mime = "image/gif";
  else if (lower.endsWith(".webp")) mime = "image/webp";
  else if (lower.endsWith(".svg")) mime = "image/svg+xml";
  else if (lower.endsWith(".css")) mime = "text/css";
  else if (lower.endsWith(".html") || lower.endsWith(".htm"))
    mime = "text/html";
  else if (lower.endsWith(".json")) mime = "application/json";
  else if (lower.endsWith(".md") || lower.endsWith(".markdown"))
    mime = "text/markdown";
  else if (lower.endsWith(".txt")) mime = "text/plain";
  else if (
    lower.endsWith(".js") ||
    lower.endsWith(".mjs") ||
    lower.endsWith(".ts") ||
    lower.endsWith(".tsx")
  ) {
    mime = "text/plain";
  }

  return {
    mime,
    contentKind: mime.startsWith("image/")
      ? "image"
      : isTextMime(mime)
        ? "text"
        : "binary",
  };
}

export function isBinaryMaterial(buffer: Buffer): boolean {
  return buffer.includes(0);
}

export function isTextMime(mime: string): boolean {
  return (
    mime.startsWith("text/") ||
    mime === "application/json" ||
    mime === "image/svg+xml"
  );
}

function isInsideOrEqual(child: string, parent: string): boolean {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}
