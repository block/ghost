import { execFile } from "node:child_process";
import { lstat, readdir, stat } from "node:fs/promises";
import { join, posix, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { UsageError } from "#ghost-core";
import { isMissingPathError } from "../internal/fs.js";

/**
 * Reading a `ghost new` source: fetching it and listing the files it copies.
 * Git runs here without running code from the source.
 */

const execFileAsync = promisify(execFile);

/** Directories never copied from a source outside git, at any depth. */
const SKIPPED_DIRS = new Set([".git", "node_modules"]);
/** Files never copied from a source outside git, at any depth. */
const SKIPPED_FILES = new Set([".DS_Store"]);

/**
 * Environment variables that point git at a repository other than the one
 * in the working directory, for example when ghost runs inside a git hook.
 */
const GIT_LOCATION_ENV = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_COMMON_DIR",
  "GIT_NAMESPACE",
  "GIT_PREFIX",
  "GIT_CEILING_DIRECTORIES",
];

export interface FetchedSource {
  /** Directory holding the source's files. */
  root: string;
  /** Set for a local directory; the workspace must not sit inside it. */
  local?: string;
}

function isGitSource(spec: string): boolean {
  return (
    /^[a-z][a-z0-9+.-]*:\/\//i.test(spec) ||
    /^[\w.-]+@[\w.-]+:/.test(spec) ||
    spec.split("#")[0]?.endsWith(".git") === true
  );
}

export async function fetchSource(
  spec: string,
  stageDir: string,
  cwd: string,
): Promise<FetchedSource> {
  if (isGitSource(spec)) {
    const { url, ref, path } = parseGitSpec(spec);
    await cloneSource(spec, url, ref, stageDir, cwd);
    const root = path ? join(stageDir, path) : stageDir;
    if (!(await isDirectory(root))) {
      throw new UsageError(`${spec} has no directory ${path}.`);
    }
    return { root };
  }
  const root = resolve(cwd, spec);
  if (!(await isDirectory(root))) {
    throw new UsageError(`${spec} is not a directory or a git URL.`);
  }
  return { root, local: root };
}

/** Split `url#ref:path`. A git ref cannot contain `:`, so the split is exact. */
function parseGitSpec(spec: string): {
  url: string;
  ref?: string;
  path?: string;
} {
  const hash = spec.lastIndexOf("#");
  if (hash === -1) return { url: spec };
  const url = spec.slice(0, hash);
  const fragment = spec.slice(hash + 1);
  const colon = fragment.indexOf(":");
  const ref = (colon === -1 ? fragment : fragment.slice(0, colon)) || undefined;
  const rawPath = colon === -1 ? "" : fragment.slice(colon + 1);
  const path = posix.normalize(rawPath).replace(/^\/+|\/+$/g, "");
  if (path.startsWith("..")) {
    throw new UsageError(`${spec} names a path outside the repository.`);
  }
  return {
    url,
    ...(ref ? { ref } : {}),
    ...(path && path !== "." ? { path } : {}),
  };
}

/**
 * Clone a git source. A branch or tag clones shallow; a commit id needs the
 * history, so it clones in full and checks the commit out.
 */
async function cloneSource(
  spec: string,
  url: string,
  ref: string | undefined,
  stageDir: string,
  cwd: string,
): Promise<void> {
  try {
    if (ref && /^[0-9a-f]{7,64}$/i.test(ref)) {
      await git(
        ["clone", "--quiet", "--no-checkout", "--", url, stageDir],
        cwd,
      );
      await git(["checkout", "--quiet", "--detach", ref], stageDir);
      return;
    }
    const args = ["clone", "--quiet", "--depth", "1"];
    if (ref) args.push("--branch", ref);
    await git([...args, "--", url, stageDir], cwd);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") throw gitMissing();
    throw new Error(`Cannot clone ${spec}: ${gitMessage(err)}`);
  }
}

/**
 * The files a source copies. Inside a git work tree: what git would keep,
 * tracked files and untracked files that are not ignored. Elsewhere: every
 * regular file.
 */
export async function readSourceFiles(
  root: string,
  spec: string,
  skipTopLevel: string[],
): Promise<string[]> {
  const keep = (rel: string) => !skipTopLevel.includes(rel.split("/")[0] ?? "");
  const tracked = await readGitFiles(root);
  if (!tracked) return (await walkFiles(root, spec)).filter(keep);
  const files = tracked.filter(keep);
  await assertRegularFiles(root, spec, files);
  return files;
}

/** A directory's files as git sees them, or undefined outside git. */
async function readGitFiles(root: string): Promise<string[] | undefined> {
  let inside: string;
  try {
    inside = await git(["rev-parse", "--is-inside-work-tree"], root);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") throw gitMissing();
    return undefined;
  }
  if (inside.trim() !== "true") return undefined;
  const files = splitNul(
    await git(
      ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
      root,
    ),
  ).sort();
  // An ignored directory lists nothing; copy it from disk instead.
  return files.length === 0 ? undefined : files;
}

async function assertRegularFiles(
  root: string,
  spec: string,
  files: string[],
): Promise<void> {
  for (const rel of files) {
    let info: Awaited<ReturnType<typeof lstat>>;
    try {
      info = await lstat(join(root, rel));
    } catch (err) {
      if (isMissingPathError(err)) {
        throw new UsageError(
          `${spec}: ${rel} is tracked but missing. Commit or restore it, then run ghost new again.`,
        );
      }
      throw err;
    }
    if (!info.isFile()) throw notRegular(spec, rel, info.isSymbolicLink());
  }
}

/** Every regular file under a directory outside git, sorted. */
async function walkFiles(root: string, spec: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      const rel = relative(root, path).split(sep).join("/");
      if (entry.isSymbolicLink()) throw notRegular(spec, rel, true);
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name)) await walk(path);
      } else if (entry.isFile() && !SKIPPED_FILES.has(entry.name)) {
        out.push(rel);
      }
    }
  };
  await walk(root);
  return out.sort();
}

function notRegular(spec: string, rel: string, symlink: boolean): UsageError {
  return new UsageError(
    `${spec}: ${rel} is ${symlink ? "a symlink" : "not a regular file"}. ghost new copies regular files only.`,
  );
}

/**
 * Run git without running code from a source: hooks and the fsmonitor are
 * off, and variables that would point git at another repository are unset.
 */
export async function git(args: string[], cwd: string): Promise<string> {
  const env = { ...process.env };
  for (const key of GIT_LOCATION_ENV) delete env[key];
  const { stdout } = await execFileAsync(
    "git",
    ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", ...args],
    { cwd, env, maxBuffer: 64 * 1024 * 1024 },
  );
  return stdout;
}

function gitMissing(): Error {
  return new Error(
    "ghost new needs git on PATH: it reads git sources and commits the workspace baseline.",
  );
}

function gitMessage(err: unknown): string {
  const stderr = (err as { stderr?: string }).stderr?.trim();
  return stderr || (err instanceof Error ? err.message : String(err));
}

function splitNul(output: string): string[] {
  return output.split("\0").filter((entry) => entry.length > 0);
}

async function isDirectory(path: string): Promise<boolean> {
  return stat(path).then(
    (s) => s.isDirectory(),
    () => false,
  );
}

export async function isFile(path: string): Promise<boolean> {
  return stat(path).then(
    (s) => s.isFile(),
    () => false,
  );
}
