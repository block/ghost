import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { promisify } from "node:util";
import { UsageError } from "#ghost-core";
import { isMissingPathError } from "../internal/fs.js";
import {
  GHOST_EVENTS_FILENAME,
  GHOST_MANIFEST_FILENAME,
  GHOST_PACKAGE_DIR,
} from "../scan/constants.js";
import {
  lintGhostPackage,
  loadGhostPackage,
  resolveGhostPackage,
} from "../scan/ghost-package.js";
import {
  GHOST_WORKSPACE_RECORD,
  type GhostSourceRecord,
  type GhostWorkspaceRecord,
} from "./record.js";

const execFileAsync = promisify(execFile);

/** Directories never copied from a source and never part of its digest. */
const SKIPPED_DIRS = new Set([".git", "node_modules"]);

export interface NewGhostWorkspaceOptions {
  /** Directory to create. Must be missing or empty. */
  dir: string;
  /** Template source: a local directory or a git URL with optional `#ref`. */
  template: string;
  /**
   * Packet source. Defaults to the template's own `.ghost/` when the
   * template is a kit, otherwise to the package resolved from `cwd`.
   */
  packet?: string;
  cwd?: string;
}

export interface NewGhostWorkspaceResult {
  dir: string;
  record: GhostWorkspaceRecord;
  /** Workspace-relative paths written, sorted. */
  files: string[];
}

interface FetchedSource {
  root: string;
  source: string;
  /** Set when the source is pinned by a git commit. */
  commit?: string;
}

/**
 * Create a prepared workspace: the template's files, the packet under
 * `.ghost/`, `ghost.json`, an `AGENTS.md` block naming the package, and a
 * baseline commit. ghost copies and records; it generates no brand file.
 *
 * A template that holds a package in `.ghost/` is a kit. Its own packet is
 * used unless `packet` is given, in which case the given packet replaces it.
 * Either way the workspace holds exactly one packet.
 */
export async function newGhostWorkspace(
  options: NewGhostWorkspaceOptions,
): Promise<NewGhostWorkspaceResult> {
  const cwd = options.cwd ?? process.cwd();
  const target = resolve(cwd, options.dir);
  const created = await assertEmptyTarget(target);
  const stage = await mkdtemp(join(tmpdir(), "ghost-new-"));
  let wrote = false;
  try {
    const template = await fetchSource(
      options.template,
      join(stage, "template"),
      cwd,
    );
    const kitPacket = join(template.root, GHOST_PACKAGE_DIR);
    const isKit = await isFile(join(kitPacket, GHOST_MANIFEST_FILENAME));
    let packetSource: FetchedSource;
    let packetRoot: string;
    if (options.packet === undefined && isKit) {
      packetSource = template;
      packetRoot = kitPacket;
    } else {
      const packetSpec =
        options.packet ?? resolveGhostPackage(undefined, cwd).packageDir;
      if (options.packet === undefined && !(await isDirectory(packetSpec))) {
        throw new UsageError(
          `No packet at ${packetSpec}. Pass --packet <src>, use a template that holds .ghost/, or run ghost new where .ghost/ exists.`,
        );
      }
      packetSource = await fetchSource(packetSpec, join(stage, "packet"), cwd);
      packetRoot = await locatePackage(packetSource.root, packetSpec);
    }
    const id = await readPacketId(packetRoot);

    wrote = true;
    await mkdir(target, { recursive: true });
    const files = await copyTree(template.root, target, [
      GHOST_PACKAGE_DIR,
      GHOST_WORKSPACE_RECORD,
    ]);
    const packetFiles = await copyTree(
      packetRoot,
      join(target, GHOST_PACKAGE_DIR),
      [GHOST_EVENTS_FILENAME],
    );
    files.push(...packetFiles.map((f) => `${GHOST_PACKAGE_DIR}/${f}`));

    const record: GhostWorkspaceRecord = {
      template: await pin(template, template.root, [
        GHOST_PACKAGE_DIR,
        GHOST_WORKSPACE_RECORD,
      ]),
      packet: {
        id,
        ...(await pin(packetSource, packetRoot, [GHOST_EVENTS_FILENAME])),
      },
    };
    await writeFile(
      join(target, GHOST_WORKSPACE_RECORD),
      `${JSON.stringify(record, null, 2)}\n`,
    );
    await writeAgentsBlock(join(target, "AGENTS.md"), id);
    files.push(GHOST_WORKSPACE_RECORD);
    if (!files.includes("AGENTS.md")) files.push("AGENTS.md");

    await commitBaseline(target);
    return { dir: target, record, files: files.sort() };
  } catch (err) {
    if (wrote) {
      await (created
        ? rm(target, { recursive: true, force: true })
        : emptyDir(target));
    }
    throw err;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

/**
 * Pin a source by its git commit, or, with no clean commit, by a digest of
 * the files copied from it.
 */
async function pin(
  source: FetchedSource,
  copiedRoot: string,
  skipTopLevel: string[],
): Promise<GhostSourceRecord> {
  return source.commit
    ? { source: source.source, commit: source.commit }
    : {
        source: source.source,
        digest: await digestTree(copiedRoot, skipTopLevel),
      };
}

async function assertEmptyTarget(target: string): Promise<boolean> {
  let entries: string[];
  try {
    entries = await readdir(target);
  } catch (err) {
    if (isMissingPathError(err)) return true;
    throw err;
  }
  if (entries.length > 0) {
    throw new UsageError(
      `${target} is not empty. ghost new only creates a workspace in a missing or empty directory.`,
    );
  }
  return false;
}

async function emptyDir(dir: string): Promise<void> {
  for (const entry of await readdir(dir)) {
    await rm(join(dir, entry), { recursive: true, force: true });
  }
}

function isGitSource(spec: string): boolean {
  return (
    /^[a-z][a-z0-9+.-]*:\/\//i.test(spec) ||
    /^[\w.-]+@[\w.-]+:/.test(spec) ||
    spec.split("#")[0]?.endsWith(".git") === true
  );
}

async function fetchSource(
  spec: string,
  stageDir: string,
  cwd: string,
): Promise<FetchedSource> {
  if (isGitSource(spec)) {
    const [url, ref] = splitRef(spec);
    const args = ["clone", "--quiet", "--depth", "1"];
    if (ref) args.push("--branch", ref);
    args.push("--", url, stageDir);
    try {
      await git(args, cwd);
    } catch (err) {
      throw new UsageError(`Cannot clone ${spec}: ${gitMessage(err)}`);
    }
    const commit = (await git(["rev-parse", "HEAD"], stageDir)).trim();
    return { root: stageDir, source: spec, commit };
  }
  const root = resolve(cwd, spec);
  if (!(await isDirectory(root))) {
    throw new UsageError(`${spec} is not a directory or a git URL.`);
  }
  const commit = await cleanCommit(root);
  return { root, source: root, ...(commit ? { commit } : {}) };
}

function splitRef(spec: string): [string, string | undefined] {
  const hash = spec.lastIndexOf("#");
  if (hash === -1) return [spec, undefined];
  return [spec.slice(0, hash), spec.slice(hash + 1) || undefined];
}

/**
 * The commit of a directory whose files are tracked in a git work tree with
 * no local changes. An untracked or ignored directory has no commit.
 */
async function cleanCommit(dir: string): Promise<string | undefined> {
  try {
    const tracked = await git(["ls-files", "--", "."], dir);
    if (tracked.trim().length === 0) return undefined;
    const status = await git(
      ["status", "--porcelain", "--untracked-files=all", "--", "."],
      dir,
    );
    if (status.trim().length > 0) return undefined;
    return (await git(["rev-parse", "HEAD"], dir)).trim();
  } catch {
    return undefined;
  }
}

/** A packet source is a package directory, or a directory holding one in `.ghost/`. */
async function locatePackage(root: string, spec: string): Promise<string> {
  for (const candidate of [root, join(root, GHOST_PACKAGE_DIR)]) {
    if (await isFile(join(candidate, GHOST_MANIFEST_FILENAME))) {
      return candidate;
    }
  }
  throw new UsageError(
    `No ghost package in ${spec} (expected ${GHOST_MANIFEST_FILENAME} at its root or in ${GHOST_PACKAGE_DIR}/).`,
  );
}

async function readPacketId(root: string): Promise<string> {
  const report = await lintGhostPackage(root);
  if (report.errors > 0) {
    const lines = report.issues
      .filter((issue) => issue.severity === "error")
      .map(
        (issue) =>
          `  [${issue.rule}] ${issue.message}${issue.path ? ` @ ${issue.path}` : ""}`,
      );
    throw new UsageError(
      `The packet at ${root} does not validate; nothing was written.\n${lines.join("\n")}`,
    );
  }
  return (await loadGhostPackage(resolveGhostPackage(root))).manifest.id;
}

async function listFiles(
  root: string,
  skipTopLevel: string[],
): Promise<string[]> {
  const out: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      const rel = relative(root, path).split("\\").join("/");
      if (dir === root && skipTopLevel.includes(entry.name)) continue;
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name)) await walk(path);
      } else if (entry.isFile()) {
        out.push(rel);
      }
    }
  };
  await walk(root);
  return out.sort();
}

async function copyTree(
  from: string,
  to: string,
  skipTopLevel: string[],
): Promise<string[]> {
  const files = await listFiles(from, skipTopLevel);
  for (const rel of files) {
    const dest = join(to, rel);
    await mkdir(dirname(dest), { recursive: true });
    await copyFile(join(from, rel), dest);
  }
  return files;
}

async function digestTree(
  root: string,
  skipTopLevel: string[],
): Promise<string> {
  const hash = createHash("sha256");
  for (const rel of await listFiles(root, skipTopLevel)) {
    hash.update(rel).update("\0");
    hash.update(await readFile(join(root, rel))).update("\0");
  }
  return `sha256:${hash.digest("hex")}`;
}

function agentsBlock(id: string): string {
  return `## Brand

This workspace uses the ghost package \`${id}\`, in \`.ghost/\`. Before you
make anything, run \`ghost gather "<task>"\`, pull every node whose situation
applies with \`ghost pull <id>...\`, then build on the starter files. Do not
edit \`.ghost/\` during the task.
`;
}

/** The block as `agentsBlock` writes it, for any package id. */
const AGENTS_BLOCK =
  /\n*## Brand\n\nThis workspace uses the ghost package `[^`]*`[\s\S]*?during the task\.\n/g;

/**
 * Append the block naming the package to `AGENTS.md`, replacing a block a
 * previous `ghost new` wrote (a kit committed from a workspace has one).
 */
async function writeAgentsBlock(path: string, id: string): Promise<void> {
  let existing = "";
  try {
    existing = await readFile(path, "utf8");
  } catch (err) {
    if (!isMissingPathError(err)) throw err;
  }
  const kept = existing.replace(AGENTS_BLOCK, "").trimEnd();
  const lead = kept.length > 0 ? `${kept}\n\n` : "";
  await writeFile(path, `${lead}${agentsBlock(id)}`);
}

async function commitBaseline(dir: string): Promise<void> {
  await git(["init", "--quiet"], dir);
  await git(["add", "--all"], dir);
  await git(
    [
      "-c",
      "user.name=ghost",
      "-c",
      "user.email=ghost@localhost",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "--quiet",
      "-m",
      "ghost new: baseline",
    ],
    dir,
  );
}

/** Run git with hooks off: ghost new runs no code from sources or config. */
async function git(args: string[], cwd: string): Promise<string> {
  const { stdout } = await execFileAsync(
    "git",
    ["-c", "core.hooksPath=/dev/null", ...args],
    { cwd },
  );
  return stdout;
}

function gitMessage(err: unknown): string {
  const stderr = (err as { stderr?: string }).stderr?.trim();
  return stderr || (err instanceof Error ? err.message : String(err));
}

async function isDirectory(path: string): Promise<boolean> {
  return stat(path).then(
    (s) => s.isDirectory(),
    () => false,
  );
}

async function isFile(path: string): Promise<boolean> {
  return stat(path).then(
    (s) => s.isFile(),
    () => false,
  );
}
