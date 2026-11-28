import { spawn } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const BIN = resolve("packages/ghost/dist/bin.js");
const COVER =
  "Keep the reader's task visible.\n\n## If no guidance applies\n\nAsk before inventing identity.";
type FixtureNode = { id: string; applicability: string; body: string };

// Fixture-derived expectations deliberately do not call ghost's formatter.
function markdownNode(node: FixtureNode): string {
  return `# \`${node.id}\`\n\nApplies when: ${node.applicability}\n\n${node.body}`;
}

function content(label: string, lines: number): string {
  return Array.from(
    { length: lines },
    (_, index) =>
      `${label} ${index}: café / 日本語 / 🧭 / e\u0301 / <&> / "quoted" / \\path`,
  ).join("\n");
}

describe("complete producer output through process pipes", () => {
  let dir: string;
  let packageDir: string;
  const cover = { id: "cover", applicability: "Every task.", body: COVER };

  beforeEach(async () => {
    // realpath: the CLI resolves the package dir through symlinks (/var is
    // /private/var on macOS) and the repo root must agree for relative paths.
    dir = await mkdtemp(
      join(await realpath(tmpdir()), "ghost-producer-delivery-"),
    );
    packageDir = join(dir, ".ghost");
    await mkdir(packageDir);
    await writeFile(
      join(packageDir, "manifest.yml"),
      "schema: ghost.package/v1\nid: delivery-test\ncover: cover\n",
    );
    await writeNode(cover);
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function writeNode(node: FixtureNode): Promise<void> {
    await writeFile(
      join(packageDir, `${node.id}.md`),
      `---\nfor: ${JSON.stringify(node.applicability)}\n---\n\n${node.body}\n`,
    );
  }

  function run(args: string[], slow = false) {
    return captureProcess(["--package", packageDir, ...args], dir, slow);
  }

  it("preserves every byte of a large Unicode Markdown pull with a slow reader", async () => {
    const node = {
      id: "rule.long",
      applicability: "Large writing task.",
      body: content("large", 16000),
    };
    await writeNode(node);
    const expected = `${markdownNode(cover)}\n\n---\n\n${markdownNode(node)}\n`;
    expect(Buffer.byteLength(expected)).toBeGreaterThan(1024 * 1024);
    const result = await run(["pull", node.id, "--no-events"], true);
    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout.equals(Buffer.from(expected))).toBe(true);
  });

  it("preserves all JSON string content, including Unicode and escaping, with a slow reader", async () => {
    const node = {
      id: "rule.long",
      applicability: "Large writing task.",
      body: content("json", 16000),
    };
    await writeNode(node);
    const result = await run(
      ["pull", node.id, "--no-events", "--format", "json"],
      true,
    );
    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
    const packet = JSON.parse(result.stdout.toString("utf8"));
    expect(packet.ids).toEqual([node.id]);
    expect(packet.cover.node.body).toBe(COVER);
    expect(packet.nodes).toEqual([
      { id: node.id, kind: "rule", for: node.applicability, body: node.body },
    ]);
    expect(packet).not.toHaveProperty("skeletons");
  });

  it("preserves aggregate output across many selected nodes in both formats", async () => {
    const nodes = Array.from({ length: 24 }, (_, index) => ({
      id: `rule.item-${String(index).padStart(3, "0")}`,
      applicability: `Task ${index}.`,
      body: content(`node-${index}`, 800),
    }));
    await Promise.all(nodes.map(writeNode));
    // Request a different order than the catalog to detect accidental reordering.
    nodes.reverse();
    const args = ["pull", ...nodes.map((node) => node.id), "--no-events"];
    const expected = `${[cover, ...nodes].map(markdownNode).join("\n\n---\n\n")}\n`;
    expect(Buffer.byteLength(expected)).toBeGreaterThan(1024 * 1024);
    const markdown = await run(args);
    expect(markdown.code).toBe(0);
    expect(markdown.stdout.equals(Buffer.from(expected))).toBe(true);
    const json = await run([...args, "--format", "json"]);
    expect(json.code).toBe(0);
    expect(JSON.parse(json.stdout.toString("utf8")).nodes).toEqual(
      nodes.map((node) => ({
        id: node.id,
        kind: "rule",
        for: node.applicability,
        body: node.body,
      })),
    );
  });

  it("delivers the entire selectable menu, including late applicability entries", async () => {
    const nodes = Array.from({ length: 256 }, (_, index) => ({
      id: `rule.item-${String(index).padStart(3, "0")}`,
      applicability:
        `Situation ${index}: ${"日本語 🧭 precise condition ".repeat(10)}`.trim(),
      body: `Rule ${index}.`,
    }));
    await Promise.all(nodes.map(writeNode));
    const markdown = await run(["gather", "All situations."], true);
    expect(markdown.code).toBe(0);
    expect(markdown.stdout.byteLength).toBeGreaterThan(64 * 1024);
    const entries = [
      ...markdown.stdout
        .toString("utf8")
        .matchAll(/^- `([^`]+)`\n {2}- Applies when: (.+)$/gm),
    ].map((match) => ({ id: match[1], for: match[2] }));
    const expected = nodes.map((node) => ({
      id: node.id,
      for: node.applicability,
    }));
    expect(entries).toEqual(expected);
    const json = await run(["gather", "All situations.", "--format", "json"]);
    expect(json.code).toBe(0);
    expect(
      JSON.parse(json.stdout.toString("utf8")).nodes.map(
        (node: { id: string; for: string }) => ({ id: node.id, for: node.for }),
      ),
    ).toEqual(expected);
  });

  it("accounts for cover, guidance, and explicit misses without including checks or material contents", async () => {
    const body =
      "Preserve the unique task constraint. Start from materials/surface.html.";
    const surface = "<section>\n  <h1>日本語 🧭</h1>\n</section>";
    await mkdir(join(packageDir, "materials"));
    await writeFile(join(packageDir, "materials", "surface.html"), surface);
    await writeFile(
      join(packageDir, "rule.surface.md"),
      `---\nfor: Composing a page.\n---\n\n${body}\n`,
    );
    await mkdir(join(packageDir, "checks"));
    await writeFile(
      join(packageDir, "checks", "surface.md"),
      "---\nname: Surface\ndescription: Review the surface.\nseverity: high\nreferences:\n  - rule.surface\n---\n\nPRIVATE_CHECK_BODY_NOT_FOR_GENERATION\n",
    );
    const args = ["pull", "rule.surface", "rule.unknown", "--no-events"];
    const json = await run([...args, "--format", "json"]);
    expect(json.code).toBe(0);
    const packet = JSON.parse(json.stdout.toString("utf8"));
    expect(packet.ids).toEqual(["rule.surface"]);
    expect(
      packet.missed.map((miss: { requested: string }) => miss.requested),
    ).toEqual(["rule.unknown"]);
    expect(packet.cover.node.body).toBe(COVER);
    expect(packet.nodes).toEqual([
      {
        id: "rule.surface",
        kind: "rule",
        for: "Composing a page.",
        body,
      },
    ]);
    const markdown = await run(args);
    const expected = `${markdownNode(cover)}\n\n---\n\n${markdownNode({ id: "rule.surface", applicability: "Composing a page.", body })}\n`;
    expect(markdown.code).toBe(0);
    expect(markdown.stdout.equals(Buffer.from(expected))).toBe(true);
    expect(markdown.stderr).toContain("rule.unknown");
    for (const out of [json.stdout, markdown.stdout]) {
      const text = out.toString("utf8");
      expect(text).not.toContain("PRIVATE_CHECK_BODY_NOT_FOR_GENERATION");
      expect(text).not.toContain("<section>");
    }
  });

  it("delivers the bare-pull cover in full and nothing when there is no cover", async () => {
    const covered = await run(["pull", "--no-events"]);
    expect(covered.code).toBe(0);
    expect(covered.stdout.equals(Buffer.from(`${markdownNode(cover)}\n`))).toBe(
      true,
    );
    await writeFile(
      join(packageDir, "manifest.yml"),
      "schema: ghost.package/v1\nid: delivery-test\n",
    );
    const bare = await run(["pull", "--no-events"]);
    expect(bare.code).toBe(0);
    expect(bare.stdout.toString("utf8")).not.toContain("ghost default");
    const json = await run(["pull", "--no-events", "--format", "json"]);
    expect(json.code).toBe(0);
    const packet = JSON.parse(json.stdout.toString("utf8"));
    expect(packet.cover).toEqual({ state: "absent" });
    expect(packet).not.toHaveProperty("fallback");
    expect(packet.nodes).toEqual([]);
  });
});

/** Capture Buffers before decoding so a chunk boundary cannot corrupt Unicode. */
function captureProcess(
  args: string[],
  cwd: string,
  slow: boolean,
): Promise<{ code: number | null; stdout: Buffer; stderr: string }> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [BIN, ...args], {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let resume: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, 10000);
    child.stdout.on("data", (chunk: Buffer) => {
      stdout.push(chunk);
      if (slow) {
        child.stdout.pause();
        resume = setTimeout(() => child.stdout.resume(), 2);
      }
    });
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.on("error", (error) => {
      clearTimeout(timeout);
      clearTimeout(resume);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timeout);
      clearTimeout(resume);
      if (timedOut) reject(new Error("ghost process output timed out"));
      else
        resolvePromise({
          code,
          stdout: Buffer.concat(stdout),
          stderr: Buffer.concat(stderr).toString("utf8"),
        });
    });
  });
}
