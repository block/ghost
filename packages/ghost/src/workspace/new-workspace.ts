import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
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
import { GHOST_WORKSPACE_RECORD, type GhostWorkspaceRecord } from "./record.js";
import {
  type FetchedSource,
  fetchSource,
  git,
  isDirectory,
  isFile,
  joinPath,
  readSourceFiles,
} from "./sources.js";

/** The ignore line `ghost new` keeps in the workspace's `.gitignore`. */
const EVENTS_IGNORE = `${GHOST_PACKAGE_DIR}/${GHOST_EVENTS_FILENAME}`;

export interface NewGhostWorkspaceOptions {
  /** Directory to create. Must be missing or empty. */
  dir: string;
  /**
   * Template source: a local directory, or a git URL with an optional
   * `#ref`, `#ref:path`, or `#:path`.
   */
  template: string;
  /**
   * Packet source, in the same forms. Defaults to the template's own
   * `.ghost/` when the template is a kit, otherwise to the package resolved
   * from `cwd`.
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

/**
 * Create a prepared workspace: the template's files, the packet under
 * `.ghost/`, `ghost.json`, an `AGENTS.md` block naming the package, and a
 * baseline commit. ghost copies and records; it generates no brand file.
 *
 * A template that holds a package in `.ghost/` is a kit. Its own packet is
 * used unless `packet` is given, in which case the given packet replaces it.
 * Either way the workspace holds exactly one packet.
 *
 * Inside a git work tree a source copies what git would keep: tracked files
 * and untracked files that are not ignored. It is pinned by commit when
 * those files match `HEAD`, otherwise by a digest of the files copied.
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
      target,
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
      packetSource = await fetchSource(
        packetSpec,
        join(stage, "packet"),
        cwd,
        target,
      );
      packetRoot = await locatePackage(packetSource.root, packetSpec);
    }
    for (const source of [template, packetSource]) {
      if (source.local && isWithin(target, source.local)) {
        throw new UsageError(
          `${target} is inside the source ${source.local}. Create the workspace outside its template and packet.`,
        );
      }
    }
    const id = await readPacketId(packetRoot);

    const templateFiles = await readSourceFiles(
      template.root,
      options.template,
      [GHOST_PACKAGE_DIR, GHOST_WORKSPACE_RECORD],
    );
    const packetFiles = await readSourceFiles(
      packetRoot,
      options.packet ?? options.template,
      [GHOST_EVENTS_FILENAME],
    );
    const record: GhostWorkspaceRecord = {
      template: { ...template.location, ...templateFiles.version },
      packet: {
        id,
        ...packetSource.location,
        ...(packetRoot === packetSource.root
          ? {}
          : { path: joinPath(packetSource.location.path, GHOST_PACKAGE_DIR) }),
        ...packetFiles.version,
      },
    };

    wrote = true;
    await mkdir(target, { recursive: true });
    await copyFiles(template.root, target, templateFiles.files);
    await copyFiles(
      packetRoot,
      join(target, GHOST_PACKAGE_DIR),
      packetFiles.files,
    );
    const files = [
      ...templateFiles.files,
      ...packetFiles.files.map((f) => `${GHOST_PACKAGE_DIR}/${f}`),
    ];
    await writeFile(
      join(target, GHOST_WORKSPACE_RECORD),
      `${JSON.stringify(record, null, 2)}\n`,
    );
    await writeAgentsBlock(join(target, "AGENTS.md"), id);
    await ignoreEvents(join(target, ".gitignore"));
    for (const file of [GHOST_WORKSPACE_RECORD, "AGENTS.md", ".gitignore"]) {
      if (!files.includes(file)) files.push(file);
    }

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

async function assertEmptyTarget(target: string): Promise<boolean> {
  let entries: string[];
  try {
    entries = await readdir(target);
  } catch (err) {
    if (isMissingPathError(err)) return true;
    if ((err as NodeJS.ErrnoException).code === "ENOTDIR") {
      throw new UsageError(
        `${target} is a file. ghost new only creates a workspace in a missing or empty directory.`,
      );
    }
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

function isWithin(path: string, dir: string): boolean {
  return path === dir || path.startsWith(`${dir}${sep}`);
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

async function copyFiles(
  from: string,
  to: string,
  files: string[],
): Promise<void> {
  for (const rel of files) {
    const dest = join(to, rel);
    await mkdir(dirname(dest), { recursive: true });
    await copyFile(join(from, rel), dest);
  }
}

const AGENTS_OPEN = "<!-- ghost -->";
const AGENTS_CLOSE = "<!-- /ghost -->";

function agentsBlock(id: string): string {
  return `${AGENTS_OPEN}
## Brand

This workspace uses the ghost package \`${id}\`, in \`.ghost/\`. Before you
make anything, run \`ghost gather "<task>"\`, pull every node whose situation
applies with \`ghost pull <id>...\`, then build on the starter files. Do not
edit \`.ghost/\` during the task.
${AGENTS_CLOSE}
`;
}

/** A block between the markers, with any blank lines before it. */
const AGENTS_BLOCK = /(?:\r?\n)*<!-- ghost -->[\s\S]*?<!-- \/ghost -->\r?\n?/g;

/**
 * Append the block naming the package to `AGENTS.md`, replacing a block a
 * previous `ghost new` wrote (a kit committed from a workspace has one).
 */
async function writeAgentsBlock(path: string, id: string): Promise<void> {
  const existing = (await readOptional(path)) ?? "";
  const kept = existing.replace(AGENTS_BLOCK, "").trimEnd();
  const lead = kept.length > 0 ? `${kept}\n\n` : "";
  await writeFile(path, `${lead}${agentsBlock(id)}`);
}

/** Keep the event tape out of the workspace's commits. */
async function ignoreEvents(path: string): Promise<void> {
  const existing = (await readOptional(path)) ?? "";
  const lines = existing.split(/\r?\n/).map((line) => line.trim());
  if (lines.includes(EVENTS_IGNORE) || lines.includes(`/${EVENTS_IGNORE}`)) {
    return;
  }
  const lead =
    existing.length === 0 || existing.endsWith("\n")
      ? existing
      : `${existing}\n`;
  await writeFile(path, `${lead}${EVENTS_IGNORE}\n`);
}

async function readOptional(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (err) {
    if (isMissingPathError(err)) return undefined;
    throw err;
  }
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
