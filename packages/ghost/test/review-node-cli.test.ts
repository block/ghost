import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildCli, buildCliManifest } from "../src/cli.js";
import { runCli } from "./cli-test-utils.js";

const bin = fileURLToPath(new URL("../dist/bin.js", import.meta.url));
const diff = [
  "diff --git a/brand/logo.svg b/brand/logo.svg",
  "--- a/brand/logo.svg",
  "+++ b/brand/logo.svg",
  "@@ -1 +1 @@",
  "-old",
  "+new",
  "diff --git a/new.html b/new.html",
  "new file mode 100644",
  "--- /dev/null",
  "+++ b/new.html",
  "@@ -0,0 +1 @@",
  "+<main>New page</main>",
].join("\n");
describe("review explicit guidance CLI", () => {
  let dir: string;
  let packageDir: string;
  const review = (...args: string[]) =>
    runCli(["review", "--diff=-", "--format", "json", ...args], dir, {
      stdin: diff,
    });
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ghost-review-node-"));
    packageDir = join(dir, ".ghost");
    await mkdir(join(packageDir, "checks"), { recursive: true });
    const files: Record<string, string> = {
      "manifest.yml":
        "schema: ghost.package/v1\nid: review-test\ncover: voice\n",
      "voice.md": "---\nfor: All writing.\n---\n\nUse concrete words.\n",
    };
    for (const name of ["logo", "layout"]) {
      files[`asset.${name}.md`] =
        `---\nfor: ${name} work.\n---\n\nPreserve ${name} guidance.\n`;
    }
    for (const [name, reference] of Object.entries({
      logo: "asset.logo",
      layout: "asset.layout",
      words: "voice",
    })) {
      files[`checks/${name}.md`] =
        `---\nname: ${name}\ndescription: Review ${name}.\nseverity: medium\nreferences:\n  - ${reference}\n---\n\nCheck ${name}.\n`;
    }
    await Promise.all(
      Object.entries(files).map(([path, text]) =>
        writeFile(join(packageDir, path), text),
      ),
    );
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  });

  it("names guidance and offers every check, deduplicating repeated flags", async () => {
    const result = await review(
      "--node",
      "asset.layout",
      "--node=voice",
      "--node",
      "asset.layout",
    );
    expect(result.code).toBe(0);
    const packet = JSON.parse(result.stdout);
    expect(packet.nodes.map((node: { id: string }) => node.id)).toEqual([
      "asset.layout",
      "voice",
    ]);
    expect(packet.nodes[0].prose).toContain("Preserve layout guidance.");
    expect(packet.touchedFiles).toEqual(["brand/logo.svg", "new.html"]);
    expect(
      packet.checks.map((check: { id: string }) => check.id).sort(),
    ).toEqual(["layout", "logo", "words"]);
    for (const key of ["explicitNodes", "materialNodes", "gaps"]) {
      expect(packet).not.toHaveProperty(key);
    }
  });

  it("offers every check and omits nodes when no node is named", async () => {
    const result = await review();
    expect(result.code).toBe(0);
    const packet = JSON.parse(result.stdout);
    expect(packet).not.toHaveProperty("nodes");
    expect(
      packet.checks.map((check: { id: string }) => check.id).sort(),
    ).toEqual(["layout", "logo", "words"]);
    for (const check of packet.checks) {
      expect(check).not.toHaveProperty("offered");
    }
  });

  it.each([
    ["missing"],
    ["asset.layout", "missing", "also-missing"],
    ["asset.layout,voice"],
    ["voice#heading"],
  ])("rejects exact unknown IDs before reading a diff file: %j", async (...ids) => {
    const result = await runCli(
      [
        "review",
        "--package",
        packageDir,
        "--diff",
        "absent.diff",
        ...ids.flatMap((id) => ["--node", id]),
      ],
      dir,
    );
    expect(result.code).toBe(2);
    expect(result.stdout).toBe("");
    for (const id of ids.filter((id) => id !== "asset.layout")) {
      expect(result.stderr).toContain(id);
    }
    expect(result.stderr).toContain("ghost gather");
    expect(result.stderr).toContain("same --package");
    expect(result.stderr).not.toContain("ENOENT");
  });

  it("rejects invalid IDs before stdin or git access", async () => {
    const stdinRead = vi.spyOn(process.stdin, "setEncoding");
    for (const source of [["--diff=-"], ["--base", "missing-ref"]]) {
      const result = await runCli(
        ["review", "--node", "missing", ...source],
        dir,
      );
      expect(result.code).toBe(2);
      expect(result.stdout).toBe("");
      expect(result.stderr).toContain("missing");
      expect(result.stderr).not.toMatch(/fatal:|Command failed/);
    }
    expect(stdinRead).not.toHaveBeenCalled();
  });

  it.each([
    ["--node", "   "],
    ["--node", "voice", "--node"],
  ])("rejects empty and bare repeated values before diff access: %j", async (...flags) => {
    const result = await runCli(
      ["review", "--diff", "absent.diff", ...flags],
      dir,
    );
    expect(result.code).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("--node requires");
    expect(result.stderr).not.toContain("ENOENT");
  });

  it.each([
    "--node",
    "--node=",
  ])("reports missing values through the executable parser: %s", (flag) => {
    const result = spawnSync(process.execPath, [bin, "review", flag], {
      cwd: dir,
      encoding: "utf8",
      input: "",
      timeout: 3000,
    });
    expect(result.status).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("value is missing");
    expect(result.stderr).toContain("--node <id>");
  });

  it("reviews named guidance with no checks directory or an empty one", async () => {
    await rm(join(packageDir, "checks"), { recursive: true });
    const missing = await review("--node", "voice");
    expect(missing.code).toBe(0);
    expect(JSON.parse(missing.stdout)).toMatchObject({
      nodes: [expect.objectContaining({ id: "voice" })],
      checks: [],
    });
    await mkdir(join(packageDir, "checks"));
    const empty = await review("--node", "voice");
    expect(empty.code).toBe(0);
    expect(JSON.parse(empty.stdout)).toMatchObject({
      nodes: [expect.objectContaining({ id: "voice" })],
      checks: [],
    });
  });

  it("exposes additive repeatable selection in help and the manifest", async () => {
    const help = await runCli(["review", "--help"], dir, { allowNoExit: true });
    expect(help.stdout).toContain("--node <id>");
    expect(help.stdout).toMatch(/repeat for several ids/);
    const command = buildCliManifest(buildCli(), "ghost").commands.find(
      (entry) => entry.name === "review",
    );
    expect(command?.options).toContainEqual(
      expect.objectContaining({
        rawName: "--node <id>",
        name: "node",
        takesValue: true,
      }),
    );
  });
});
