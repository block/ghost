import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { initGhostPackage, lintGhostPackage } from "../src/package.js";
import { newGhostWorkspace } from "../src/workspace/new-workspace.js";
import { runCli } from "./cli-test-utils.js";

const here = dirname(fileURLToPath(import.meta.url));
const TEMPLATE = resolve(here, "../../template-html");
const REPO_ROOT = resolve(here, "../../..");

function git(args: string[], cwd: string): string {
  return execFileSync("git", ["-c", "core.hooksPath=/dev/null", ...args], {
    cwd,
    encoding: "utf8",
  }).trim();
}

/** Where the template's lint dependencies were installed, if anywhere. */
function lintModules(): string | undefined {
  for (const dir of [TEMPLATE, REPO_ROOT]) {
    if (existsSync(join(dir, "node_modules/.bin/stylelint"))) {
      return join(dir, "node_modules");
    }
  }
  return undefined;
}

describe("ghost new", () => {
  let dir: string;
  let packet: string;

  beforeEach(async () => {
    dir = join(
      tmpdir(),
      `ghost-new-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );
    packet = join(dir, "brand", ".ghost");
    await initGhostPackage(packet);
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("prepares a workspace from the HTML template and the starter packet", async () => {
    const ws = join(dir, "ws");
    const result = await newGhostWorkspace({
      dir: ws,
      template: TEMPLATE,
      packet,
    });

    for (const file of [
      "index.html",
      "AGENTS.md",
      "CLAUDE.md",
      "README.md",
      "package.json",
      ".stylelintrc.json",
      "lint.mjs",
      "ghost.json",
      ".ghost/manifest.yml",
      ".ghost/brand.md",
      ".ghost/materials/values.css",
    ]) {
      expect(result.files).toContain(file);
      expect(existsSync(join(ws, file))).toBe(true);
    }
    expect(result.files.some((f) => f.startsWith("node_modules/"))).toBe(false);

    const index = await readFile(join(ws, "index.html"), "utf8");
    const href = index.match(/<link rel="stylesheet" href="([^"]+)"/)?.[1];
    expect(href).toBe(".ghost/materials/values.css");
    expect(existsSync(join(ws, href ?? ""))).toBe(true);

    const record = JSON.parse(await readFile(join(ws, "ghost.json"), "utf8"));
    expect(record.template.source).toBe(TEMPLATE);
    expect(record.template.commit ?? record.template.digest).toMatch(
      /^([0-9a-f]{40}|sha256:[0-9a-f]{64})$/,
    );
    expect(record.packet).toEqual({
      id: "local",
      source: packet,
      digest: expect.stringMatching(/^sha256:[0-9a-f]{64}$/),
    });

    const agents = await readFile(join(ws, "AGENTS.md"), "utf8");
    expect(agents.startsWith("# Working in this workspace")).toBe(true);
    expect(agents.match(/## Brand/g)).toHaveLength(1);
    expect(agents).toContain("ghost package `local`");
    expect(agents.split(/\s+/).length).toBeLessThan(160);
    expect(await readFile(join(ws, "CLAUDE.md"), "utf8")).toBe("@AGENTS.md\n");

    expect(git(["log", "--format=%s"], ws)).toBe("ghost new: baseline");
    expect(git(["status", "--porcelain"], ws)).toBe("");

    const report = await lintGhostPackage(join(ws, ".ghost"));
    expect(report.errors).toBe(0);
  });

  it.skipIf(lintModules() === undefined)(
    "lints a page in the workspace and fails a raw hex color",
    async () => {
      const ws = join(dir, "ws");
      await newGhostWorkspace({ dir: ws, template: TEMPLATE, packet });
      await symlink(lintModules() as string, join(ws, "node_modules"));
      const lint = () =>
        spawnSync(process.execPath, ["lint.mjs"], {
          cwd: ws,
          encoding: "utf8",
        });

      expect(lint().status).toBe(0);

      await writeFile(
        join(ws, "page.html"),
        "<!doctype html><style>p { color: #ff0000; }</style><p>x</p>\n",
      );
      const failed = lint();
      expect(failed.status).not.toBe(0);
      expect(failed.stdout + failed.stderr).toContain("color-no-hex");
    },
  );

  it("skips lint when dependencies are not installed", async () => {
    const ws = join(dir, "ws");
    await newGhostWorkspace({ dir: ws, template: TEMPLATE, packet });
    const run = spawnSync(process.execPath, ["lint.mjs"], {
      cwd: ws,
      encoding: "utf8",
    });
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("lint skipped");
  });

  it("clones git sources and records their commits", async () => {
    const templateRepo = join(dir, "template-src");
    await cp(TEMPLATE, templateRepo, {
      recursive: true,
      filter: (src) => !src.includes("node_modules"),
    });
    const brandRepo = join(dir, "brand");
    for (const repo of [templateRepo, brandRepo]) {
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
      git(["clone", "--quiet", "--bare", repo, `${repo}.git`], dir);
    }

    const ws = join(dir, "ws");
    const result = await newGhostWorkspace({
      dir: ws,
      template: `file://${templateRepo}.git`,
      packet: `file://${brandRepo}.git`,
    });

    expect(result.record.template).toEqual({
      source: `file://${templateRepo}.git`,
      commit: git(["rev-parse", "HEAD"], templateRepo),
    });
    expect(result.record.packet).toEqual({
      id: "local",
      source: `file://${brandRepo}.git`,
      commit: git(["rev-parse", "HEAD"], brandRepo),
    });
    expect(existsSync(join(ws, ".ghost/manifest.yml"))).toBe(true);
    expect(existsSync(join(ws, ".ghost/.ghost"))).toBe(false);
  }, 20_000);

  it("pins a local packet by commit only when its git tree is clean", async () => {
    const brandRepo = join(dir, "brand");
    git(["init", "--quiet"], brandRepo);
    git(["add", "--all"], brandRepo);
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
      brandRepo,
    );

    const clean = await newGhostWorkspace({
      dir: join(dir, "ws-clean"),
      template: TEMPLATE,
      packet,
    });
    expect(clean.record.packet).toEqual({
      id: "local",
      source: packet,
      commit: git(["rev-parse", "HEAD"], brandRepo),
    });

    await writeFile(join(packet, "materials", "draft.txt"), "draft\n");
    const dirty = await newGhostWorkspace({
      dir: join(dir, "ws-dirty"),
      template: TEMPLATE,
      packet,
    });
    expect(dirty.record.packet).toEqual({
      id: "local",
      source: packet,
      digest: expect.stringMatching(/^sha256:[0-9a-f]{64}$/),
    });
  });

  it("refuses a directory that is not empty", async () => {
    const ws = join(dir, "ws");
    await mkdir(ws);
    await writeFile(join(ws, "keep.txt"), "mine\n");

    await expect(
      newGhostWorkspace({ dir: ws, template: TEMPLATE, packet }),
    ).rejects.toThrow(/not empty/);
    expect(await readFile(join(ws, "keep.txt"), "utf8")).toBe("mine\n");
  });

  it("aborts on a packet that does not validate, writing nothing", async () => {
    await writeFile(
      join(packet, "foundation.color.md"),
      "---\nfor: Color.\nweight: 3\n---\n\nBody.\n",
    );
    const ws = join(dir, "ws");

    await expect(
      newGhostWorkspace({ dir: ws, template: TEMPLATE, packet }),
    ).rejects.toThrow(/does not validate/);
    expect(existsSync(ws)).toBe(false);
  });

  it("stamps the packet version on gather and pull events in the workspace", async () => {
    const ws = join(dir, "ws");
    const { record } = await newGhostWorkspace({
      dir: ws,
      template: TEMPLATE,
      packet,
    });

    expect((await runCli(["gather", "a settings page"], ws)).code).toBe(0);
    expect((await runCli(["pull", "foundation.color"], ws)).code).toBe(0);

    const events = (await readFile(join(ws, ".ghost/.events"), "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(events.map((e) => e.event)).toEqual(["gather", "pull"]);
    for (const event of events) {
      expect(event.packet).toEqual({
        id: "local",
        digest: "digest" in record.packet ? record.packet.digest : undefined,
      });
    }
  });

  it("picks up a kit whole: its own packet, one copy, one block", async () => {
    const kit = join(dir, "kit");
    await newGhostWorkspace({ dir: kit, template: TEMPLATE, packet });

    const ws = join(dir, "ws");
    const { record, files } = await newGhostWorkspace({
      dir: ws,
      template: kit,
      cwd: dir,
    });
    const head = git(["rev-parse", "HEAD"], kit);
    expect(record.template).toEqual({ source: kit, commit: head });
    expect(record.packet).toEqual({ id: "local", source: kit, commit: head });
    expect(new Set(files).size).toBe(files.length);
    expect(files).toContain(".ghost/manifest.yml");

    const agents = await readFile(join(ws, "AGENTS.md"), "utf8");
    expect(agents.startsWith("# Working in this workspace")).toBe(true);
    expect(agents.match(/## Brand/g)).toHaveLength(1);
    expect(git(["log", "--format=%s"], ws)).toBe("ghost new: baseline");
    expect(git(["status", "--porcelain"], ws)).toBe("");

    await writeFile(join(kit, ".ghost", ".events"), "{}\n");
    await writeFile(
      join(kit, ".ghost", "brand.md"),
      `${await readFile(join(kit, ".ghost", "brand.md"), "utf8")}\nDraft.\n`,
    );
    const dirty = await newGhostWorkspace({
      dir: join(dir, "ws-dirty"),
      template: kit,
      cwd: dir,
    });
    expect(existsSync(join(dir, "ws-dirty", ".ghost", ".events"))).toBe(false);
    expect(dirty.record.packet).toEqual({
      id: "local",
      source: kit,
      digest: expect.stringMatching(/^sha256:[0-9a-f]{64}$/),
    });
  });

  it("replaces a kit's packet when --packet is given", async () => {
    const kit = join(dir, "kit");
    await newGhostWorkspace({ dir: kit, template: TEMPLATE, packet });
    await writeFile(
      join(kit, ".ghost", "context.kit-only.md"),
      "---\nfor: Only in the kit.\n---\n\nBody.\n",
    );

    const other = join(dir, "other", ".ghost");
    await initGhostPackage(other);
    const manifest = join(other, "manifest.yml");
    await writeFile(
      manifest,
      (await readFile(manifest, "utf8")).replace("id: local", "id: other"),
    );

    const ws = join(dir, "ws");
    const { record } = await newGhostWorkspace({
      dir: ws,
      template: kit,
      packet: other,
    });
    expect(record.packet.id).toBe("other");
    expect(record.packet.source).toBe(other);
    expect(existsSync(join(ws, ".ghost", "context.kit-only.md"))).toBe(false);

    const agents = await readFile(join(ws, "AGENTS.md"), "utf8");
    expect(agents.match(/## Brand/g)).toHaveLength(1);
    expect(agents).toContain("ghost package `other`");
    expect(agents).not.toContain("ghost package `local`");
  });

  it("requires --template on the command line", async () => {
    const result = await runCli(["new", join(dir, "ws")], dir);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("--template");
  });
});
