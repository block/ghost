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
  initGhostPackage,
  lintGhostPackage,
  loadGhostPackage,
  resolveGhostPackage,
} from "../scan/ghost-package.js";
import {
  type FetchedSource,
  fetchSource,
  git,
  isFile,
  readSourceFiles,
} from "./sources.js";

/** The ignore line `ghost new` keeps in the workspace's `.gitignore`. */
const EVENTS_IGNORE = `${GHOST_PACKAGE_DIR}/${GHOST_EVENTS_FILENAME}`;

export interface NewGhostWorkspaceOptions {
  /** Directory to create. Must be missing or empty. */
  dir: string;
  /**
   * Vessel source: a local directory, or a git URL with an optional
   * `#ref`, `#ref:path`, or `#:path`.
   */
  vessel: string;
  /**
   * Package source, in the same forms. Defaults to the vessel's own `.ghost/`
   * when the vessel is inhabited, otherwise to the starter package.
   */
  package?: string;
  cwd?: string;
}

export interface NewGhostWorkspaceResult {
  dir: string;
  /** The id from the copied package's manifest. */
  id: string;
  /** Workspace-relative paths written, sorted. */
  files: string[];
}

/**
 * Create a prepared workspace: the vessel's files, the package under
 * `.ghost/`, an `AGENTS.md` block naming the package, and a baseline commit.
 * ghost copies; it generates no brand file.
 *
 * The package is the one `package` names, else an inhabited vessel's own
 * `.ghost/`, else the starter. It never comes from the directory ghost runs
 * in, so the same call means the same thing anywhere. Either way the
 * workspace holds exactly one package.
 *
 * Inside a git work tree a source copies what git would keep: tracked files
 * and untracked files that are not ignored.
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
    const vessel = await fetchSource(
      options.vessel,
      join(stage, "vessel"),
      cwd,
    );
    const ownPackage = join(vessel.root, GHOST_PACKAGE_DIR);
    const inhabited = await isFile(join(ownPackage, GHOST_MANIFEST_FILENAME));
    let packageSource: FetchedSource;
    let packageRoot: string;
    if (options.package !== undefined) {
      packageSource = await fetchSource(
        options.package,
        join(stage, "package"),
        cwd,
      );
      packageRoot = await locatePackage(packageSource.root, options.package);
    } else if (inhabited) {
      packageSource = vessel;
      packageRoot = ownPackage;
    } else {
      packageRoot = join(stage, "starter");
      await initGhostPackage(packageRoot);
      packageSource = { root: packageRoot };
    }
    for (const source of [vessel, packageSource]) {
      if (source.local && isWithin(target, source.local)) {
        throw new UsageError(
          `${target} is inside the source ${source.local}. Create the workspace outside its vessel and package.`,
        );
      }
    }
    const id = await readPackageId(packageRoot);

    const vesselFiles = await readSourceFiles(vessel.root, options.vessel, [
      GHOST_PACKAGE_DIR,
    ]);
    const packageFiles = await readSourceFiles(
      packageRoot,
      options.package ?? (inhabited ? options.vessel : "the starter"),
      [GHOST_EVENTS_FILENAME],
    );

    wrote = true;
    await mkdir(target, { recursive: true });
    await copyFiles(vessel.root, target, vesselFiles);
    await copyFiles(packageRoot, join(target, GHOST_PACKAGE_DIR), packageFiles);
    const files = [
      ...vesselFiles,
      ...packageFiles.map((f) => `${GHOST_PACKAGE_DIR}/${f}`),
    ];
    await writeAgentsBlock(join(target, "AGENTS.md"), id);
    await ignoreEvents(join(target, ".gitignore"));
    for (const file of ["AGENTS.md", ".gitignore"]) {
      if (!files.includes(file)) files.push(file);
    }

    await commitBaseline(target);
    return { dir: target, id, files: files.sort() };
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

/** A package source is a package directory, or a directory holding one in `.ghost/`. */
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

async function readPackageId(root: string): Promise<string> {
  const report = await lintGhostPackage(root);
  if (report.errors > 0) {
    const lines = report.issues
      .filter((issue) => issue.severity === "error")
      .map(
        (issue) =>
          `  [${issue.rule}] ${issue.message}${issue.path ? ` @ ${issue.path}` : ""}`,
      );
    throw new UsageError(
      `The package at ${root} does not validate; nothing was written.\n${lines.join("\n")}`,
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
 * previous `ghost new` wrote (an inhabited vessel committed from a workspace has one).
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
