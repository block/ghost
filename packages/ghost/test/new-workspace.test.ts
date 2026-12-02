import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import {
  chmod,
  cp,
  mkdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { initGhostPackage, lintGhostPackage } from "../src/package.js";
import { newGhostWorkspace } from "../src/workspace/new-workspace.js";
import { runCli } from "./cli-test-utils.js";

const here = dirname(fileURLToPath(import.meta.url));
const VESSELS = resolve(here, "../../../vessels");
const VESSEL = join(VESSELS, "html");
const ALDER = resolve(here, "../../../examples/alder");
const REPO_ROOT = resolve(here, "../../..");

function git(args: string[], cwd: string): string {
  return execFileSync("git", ["-c", "core.hooksPath=/dev/null", ...args], {
    cwd,
    encoding: "utf8",
  }).trim();
}

function commitAll(repo: string): void {
  git(["init", "--quiet"], repo);
  git(["add", "--all"], repo);
  git(
    [
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@localhost",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "--quiet",
      "-m",
      "init",
    ],
    repo,
  );
}

/** Where the vessel's lint dependencies were installed, if anywhere. */
function lintModules(): string | undefined {
  for (const dir of [VESSELS, REPO_ROOT]) {
    if (existsSync(join(dir, "node_modules/.bin/stylelint"))) {
      return join(dir, "node_modules");
    }
  }
  return undefined;
}

function lint(ws: string) {
  return spawnSync(process.execPath, ["lint.mjs"], {
    cwd: ws,
    encoding: "utf8",
  });
}

describe("ghost new", () => {
  let dir: string;
  let brandPackage: string;

  beforeEach(async () => {
    dir = join(
      tmpdir(),
      `ghost-new-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );
    brandPackage = join(dir, "brand", ".ghost");
    await initGhostPackage(brandPackage);
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("prepares a workspace from the HTML vessel and the starter package", async () => {
    const ws = join(dir, "ws");
    const result = await newGhostWorkspace({
      dir: ws,
      vessel: VESSEL,
      package: brandPackage,
    });

    for (const file of [
      "index.html",
      "AGENTS.md",
      "CLAUDE.md",
      "package.json",
      ".gitignore",
      ".stylelintrc.json",
      "lint.mjs",
      ".ghost/manifest.yml",
      ".ghost/brand.md",
      ".ghost/materials/values.css",
    ]) {
      expect(result.files).toContain(file);
      expect(existsSync(join(ws, file))).toBe(true);
    }
    expect(result.id).toBe("local");
    expect(existsSync(join(ws, "ghost.json"))).toBe(false);
    expect(result.files).not.toContain("README.md");
    expect(result.files.some((f) => f.startsWith("node_modules/"))).toBe(false);
    const pkg = JSON.parse(await readFile(join(ws, "package.json"), "utf8"));
    expect(pkg.name).toBe("workspace");

    const index = await readFile(join(ws, "index.html"), "utf8");
    const href = index.match(/<link rel="stylesheet" href="([^"]+)"/)?.[1];
    expect(href).toBe(".ghost/materials/values.css");
    expect(existsSync(join(ws, href ?? ""))).toBe(true);

    const agents = await readFile(join(ws, "AGENTS.md"), "utf8");
    expect(agents.startsWith("# Working in this workspace")).toBe(true);
    expect(agents.match(/<!-- ghost -->/g)).toHaveLength(1);
    expect(agents.trimEnd().endsWith("<!-- /ghost -->")).toBe(true);
    expect(agents).toContain("ghost package `local`");
    expect(agents.split(/\s+/).length).toBeLessThan(160);
    expect(await readFile(join(ws, "CLAUDE.md"), "utf8")).toBe("@AGENTS.md\n");

    expect(git(["log", "--format=%s"], ws)).toBe("ghost new: baseline");
    expect(git(["status", "--porcelain"], ws)).toBe("");

    const report = await lintGhostPackage(join(ws, ".ghost"));
    expect(report.errors).toBe(0);
  });

  it("pairs the HTML vessel with Alder: the linked values exist", async () => {
    const ws = join(dir, "ws");
    await newGhostWorkspace({
      dir: ws,
      vessel: VESSEL,
      package: ALDER,
    });
    expect(existsSync(join(ws, ".ghost/materials/values.css"))).toBe(true);
    expect(lint(ws).status).toBe(0);
  });

  it.skipIf(lintModules() === undefined)(
    "lints a page in the workspace and fails a raw hex color",
    async () => {
      const ws = join(dir, "ws");
      await newGhostWorkspace({
        dir: ws,
        vessel: VESSEL,
        package: brandPackage,
      });
      await symlink(lintModules() as string, join(ws, "node_modules"));

      expect(lint(ws).status).toBe(0);

      // Email clients ignore custom properties, so email carries literal
      // values and the lint skips it.
      await writeFile(
        join(ws, "receipt.email.html"),
        '<!doctype html><table><tr><td style="color:#1a1a1a">x</td></tr></table>\n',
      );
      expect(lint(ws).status).toBe(0);

      await writeFile(
        join(ws, "page.html"),
        "<!doctype html><style>p { color: #ff0000; }</style><p>x</p>\n",
      );
      const failed = lint(ws);
      expect(failed.status).not.toBe(0);
      expect(failed.stdout + failed.stderr).toContain("color-no-hex");
    },
  );

  it("checks linked package paths, and skips stylelint when not installed", async () => {
    const ws = join(dir, "ws");
    await newGhostWorkspace({ dir: ws, vessel: VESSEL, package: brandPackage });
    const run = lint(ws);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("stylelint skipped");

    await rm(join(ws, ".ghost/materials/values.css"));
    const broken = lint(ws);
    expect(broken.status).toBe(1);
    expect(broken.stderr).toContain(
      "index.html: .ghost/materials/values.css does not exist",
    );
  });

  it("clones git sources", async () => {
    const vesselRepo = join(dir, "vessel-src");
    await cp(VESSEL, vesselRepo, { recursive: true });
    const brandRepo = join(dir, "brand");
    for (const repo of [vesselRepo, brandRepo]) {
      commitAll(repo);
      git(["clone", "--quiet", "--bare", repo, `${repo}.git`], dir);
    }

    const ws = join(dir, "ws");
    const result = await newGhostWorkspace({
      dir: ws,
      vessel: `file://${vesselRepo}.git`,
      package: `file://${brandRepo}.git`,
    });

    expect(result.id).toBe("local");
    expect(result.files).toContain("index.html");
    expect(existsSync(join(ws, ".ghost/manifest.yml"))).toBe(true);
    expect(existsSync(join(ws, ".ghost/.ghost"))).toBe(false);
  }, 20_000);

  it("reads a ref and a path from a git source: a tag, or a commit id", async () => {
    const repo = join(dir, "vessels");
    await cp(VESSEL, join(repo, "web", "html"), { recursive: true });
    commitAll(repo);
    const first = git(["rev-parse", "HEAD"], repo);
    git(["tag", "v1"], repo);
    await writeFile(join(repo, "web", "html", "later.html"), "<p>later</p>\n");
    git(["add", "--all"], repo);
    git(
      [
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@localhost",
        "-c",
        "commit.gpgsign=false",
        "commit",
        "--quiet",
        "-m",
        "later",
      ],
      repo,
    );
    const url = `file://${repo}`;

    const tagged = await newGhostWorkspace({
      dir: join(dir, "ws-tag"),
      vessel: `${url}#v1:web/html/`,
      package: brandPackage,
    });
    expect(tagged.files).toContain("index.html");
    expect(tagged.files).not.toContain("later.html");

    const pinned = await newGhostWorkspace({
      dir: join(dir, "ws-sha"),
      vessel: `${url}#${first.slice(0, 10)}:web/html`,
      package: brandPackage,
    });
    expect(pinned.files).not.toContain("later.html");

    await expect(
      newGhostWorkspace({
        dir: join(dir, "ws-missing"),
        vessel: `${url}#v1:web/nope`,
        package: brandPackage,
      }),
    ).rejects.toThrow(/has no directory web\/nope/);
  }, 20_000);

  it("copies what git keeps from a git tree: ignored files stay behind", async () => {
    const repo = join(dir, "vessel-src");
    await cp(VESSEL, repo, { recursive: true });
    await writeFile(join(repo, ".gitignore"), "node_modules\n.env\ndist/\n");
    commitAll(repo);
    await writeFile(join(repo, ".env"), "TOKEN=secret\n");
    await mkdir(join(repo, "dist"));
    await writeFile(join(repo, "dist", "out.js"), "built\n");

    const ws = join(dir, "ws");
    await newGhostWorkspace({ dir: ws, vessel: repo, package: brandPackage });
    expect(existsSync(join(ws, ".env"))).toBe(false);
    expect(existsSync(join(ws, "dist"))).toBe(false);

    await writeFile(join(repo, "new.html"), "<p>new</p>\n");
    const untracked = await newGhostWorkspace({
      dir: join(dir, "ws-untracked"),
      vessel: repo,
      package: brandPackage,
    });
    expect(untracked.files).toContain("new.html");
  });

  it("runs no git config from a source", async () => {
    const repo = join(dir, "vessel-src");
    await cp(VESSEL, repo, { recursive: true });
    commitAll(repo);
    const marker = join(dir, "fsmonitor-ran");
    const script = join(dir, "fsmonitor.sh");
    await writeFile(script, `#!/bin/sh\ntouch "${marker}"\n`);
    await chmod(script, 0o755);
    git(["config", "core.fsmonitor", script], repo);

    await newGhostWorkspace({
      dir: join(dir, "ws"),
      vessel: repo,
      package: brandPackage,
    });
    expect(existsSync(marker)).toBe(false);
  });

  it("refuses a symlink in a source", async () => {
    const repo = join(dir, "vessel-src");
    await cp(VESSEL, repo, { recursive: true });
    await symlink("index.html", join(repo, "link.html"));
    const ws = join(dir, "ws");

    await expect(
      newGhostWorkspace({ dir: ws, vessel: repo, package: brandPackage }),
    ).rejects.toThrow(/link\.html is a symlink/);
    expect(existsSync(ws)).toBe(false);
  });

  it("refuses a workspace inside its vessel", async () => {
    const repo = join(dir, "vessel-src");
    await cp(VESSEL, repo, { recursive: true });
    await expect(
      newGhostWorkspace({
        dir: join(repo, "out"),
        vessel: repo,
        package: brandPackage,
      }),
    ).rejects.toThrow(/inside the source/);
    expect(existsSync(join(repo, "out"))).toBe(false);
  });

  it("refuses a directory that is not empty", async () => {
    const ws = join(dir, "ws");
    await mkdir(ws);
    await writeFile(join(ws, "keep.txt"), "mine\n");

    await expect(
      newGhostWorkspace({ dir: ws, vessel: VESSEL, package: brandPackage }),
    ).rejects.toThrow(/not empty/);
    expect(await readFile(join(ws, "keep.txt"), "utf8")).toBe("mine\n");
  });

  it("aborts on a package that does not validate, writing nothing", async () => {
    await writeFile(
      join(brandPackage, "foundation.color.md"),
      "---\nfor: Color.\nweight: 3\n---\n\nBody.\n",
    );
    const ws = join(dir, "ws");

    await expect(
      newGhostWorkspace({ dir: ws, vessel: VESSEL, package: brandPackage }),
    ).rejects.toThrow(/does not validate/);
    expect(existsSync(ws)).toBe(false);
  });

  it("keeps the event tape out of git, even when the package ignores nothing", async () => {
    await rm(join(brandPackage, ".gitignore"), { force: true });
    const ws = join(dir, "ws");
    await newGhostWorkspace({ dir: ws, vessel: VESSEL, package: brandPackage });

    expect(await readFile(join(ws, ".gitignore"), "utf8")).toContain(
      ".ghost/.events\n",
    );
    expect((await runCli(["gather", "a settings page"], ws)).code).toBe(0);
    expect(existsSync(join(ws, ".ghost/.events"))).toBe(true);
    expect(git(["status", "--porcelain"], ws)).toBe("");
  });

  it("uses the starter when no package is given, never the current directory's", async () => {
    const manifest = join(brandPackage, "manifest.yml");
    await writeFile(
      manifest,
      (await readFile(manifest, "utf8")).replace("id: local", "id: brand"),
    );

    const ws = join(dir, "ws");
    const { id, files } = await newGhostWorkspace({
      dir: ws,
      vessel: VESSEL,
      cwd: join(dir, "brand"),
    });
    expect(id).toBe("local");
    expect(files).toContain(".ghost/brand.md");
    expect(files).toContain(".ghost/checks/median-tells.md");
    expect((await lintGhostPackage(join(ws, ".ghost"))).errors).toBe(0);
    expect(git(["status", "--porcelain"], ws)).toBe("");
  });

  it("picks up an inhabited vessel whole: its own package, one copy, one block", async () => {
    const inhabited = join(dir, "inhabited");
    await newGhostWorkspace({
      dir: inhabited,
      vessel: VESSEL,
      package: brandPackage,
    });

    const ws = join(dir, "ws");
    const { id, files } = await newGhostWorkspace({
      dir: ws,
      vessel: inhabited,
      cwd: dir,
    });
    expect(id).toBe("local");
    expect(new Set(files).size).toBe(files.length);
    expect(files).toContain(".ghost/manifest.yml");

    const agents = await readFile(join(ws, "AGENTS.md"), "utf8");
    expect(agents.startsWith("# Working in this workspace")).toBe(true);
    expect(agents.match(/<!-- ghost -->/g)).toHaveLength(1);
    expect(agents.match(/## Brand/g)).toHaveLength(1);
    const ignores = await readFile(join(ws, ".gitignore"), "utf8");
    expect(ignores.match(/\.ghost\/\.events/g)).toHaveLength(1);
    expect(git(["log", "--format=%s"], ws)).toBe("ghost new: baseline");
    expect(git(["status", "--porcelain"], ws)).toBe("");

    await writeFile(join(inhabited, ".ghost", ".events"), "{}\n");
    await writeFile(
      join(inhabited, ".ghost", "brand.md"),
      `${await readFile(join(inhabited, ".ghost", "brand.md"), "utf8")}\nDraft.\n`,
    );
    await newGhostWorkspace({
      dir: join(dir, "ws-dirty"),
      vessel: inhabited,
      cwd: dir,
    });
    expect(existsSync(join(dir, "ws-dirty", ".ghost", ".events"))).toBe(false);
  });

  it("replaces a block a CRLF AGENTS.md carries", async () => {
    const inhabited = join(dir, "inhabited");
    await newGhostWorkspace({
      dir: inhabited,
      vessel: VESSEL,
      package: brandPackage,
    });
    const agents = join(inhabited, "AGENTS.md");
    await writeFile(
      agents,
      (await readFile(agents, "utf8")).replace(/\n/g, "\r\n"),
    );

    const ws = join(dir, "ws");
    await newGhostWorkspace({ dir: ws, vessel: inhabited, cwd: dir });
    const written = await readFile(join(ws, "AGENTS.md"), "utf8");
    expect(written.match(/<!-- ghost -->/g)).toHaveLength(1);
  });

  it("replaces an inhabited vessel's package when --package is given", async () => {
    const inhabited = join(dir, "inhabited");
    await newGhostWorkspace({
      dir: inhabited,
      vessel: VESSEL,
      package: brandPackage,
    });
    await writeFile(
      join(inhabited, ".ghost", "context.vessel-only.md"),
      "---\nfor: Only in the vessel.\n---\n\nBody.\n",
    );

    const other = join(dir, "other", ".ghost");
    await initGhostPackage(other);
    const manifest = join(other, "manifest.yml");
    await writeFile(
      manifest,
      (await readFile(manifest, "utf8")).replace("id: local", "id: other"),
    );

    const ws = join(dir, "ws");
    const { id } = await newGhostWorkspace({
      dir: ws,
      vessel: inhabited,
      package: other,
    });
    expect(id).toBe("other");
    expect(existsSync(join(ws, ".ghost", "context.vessel-only.md"))).toBe(
      false,
    );

    const agents = await readFile(join(ws, "AGENTS.md"), "utf8");
    expect(agents.match(/<!-- ghost -->/g)).toHaveLength(1);
    expect(agents).toContain("ghost package `other`");
    expect(agents).not.toContain("ghost package `local`");
  });

  it("takes the package source as --package on the command line", async () => {
    const result = await runCli(
      ["new", join(dir, "ws"), "--vessel", VESSEL, "--package", ALDER],
      dir,
    );
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("with package alder");
  });

  it("requires --vessel on the command line", async () => {
    const result = await runCli(["new", join(dir, "ws")], dir);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("--vessel");
  });
});
