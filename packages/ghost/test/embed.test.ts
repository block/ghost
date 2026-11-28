import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  gatherGhostPackage,
  loadGhostSnapshot,
  pullGhostNodes,
  stampGhostEvent,
} from "../src/embed/index.js";
import { resolveGhostPackage } from "../src/package.js";

async function writePackage(dir: string): Promise<void> {
  await mkdir(join(dir, ".ghost", "materials"), { recursive: true });
  await writeFile(
    join(dir, ".ghost", "manifest.yml"),
    "schema: ghost.package/v1\nid: local\ncover: cover\n",
  );
  await writeFile(
    join(dir, ".ghost", "cover.md"),
    "---\nfor: Cover.\n---\n\nSilence posture.\n",
  );
  await writeFile(join(dir, ".ghost", "materials", "tokens.css"), ":root{}\n");
  await writeFile(
    join(dir, ".ghost", "asset.tokens.md"),
    "---\nfor: Tokens.\n---\n\nToken prose. Open materials/tokens.css before making anything.\n",
  );
  await writeFile(
    join(dir, ".ghost", "principle.rule.md"),
    "---\nfor: Rule.\n---\n\nRule prose.\n",
  );
  await mkdir(join(dir, ".ghost", "checks"), { recursive: true });
  await writeFile(
    join(dir, ".ghost", "checks", "tokens.md"),
    "---\nname: Tokens\ndescription: Check tokens.\nseverity: medium\nreferences:\n  - asset.tokens\n---\n\nCheck body.\n",
  );
}

describe("embed contract", () => {
  let dir: string;

  beforeEach(async () => {
    dir = join(
      tmpdir(),
      `ghost-embed-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );
    await mkdir(dir, { recursive: true });
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("loads snapshot cover states without mutating events", async () => {
    await writePackage(dir);
    const paths = resolveGhostPackage(undefined, dir);

    const resolved = await loadGhostSnapshot(paths);
    expect(resolved.cover).toMatchObject({ state: "resolved", id: "cover" });
    expect(resolved.checks.size).toBe(1);
    await expect(
      readFile(join(dir, ".ghost", ".events"), "utf-8"),
    ).rejects.toThrow();
    expect(Object.isFrozen(resolved)).toBe(true);

    await writeFile(
      join(dir, ".ghost", "manifest.yml"),
      "schema: ghost.package/v1\nid: local\ncover: missing\n",
    );
    const dangling = await loadGhostSnapshot(paths);
    expect(dangling.cover).toEqual({ state: "dangling", id: "missing" });

    await writeFile(
      join(dir, ".ghost", "manifest.yml"),
      "schema: ghost.package/v1\nid: local\n",
    );
    const absent = await loadGhostSnapshot(paths);
    expect(absent.cover).toEqual({ state: "absent" });
  });

  it("gathers the menu of ids, kinds, and for lines, and separates checks", async () => {
    await writePackage(dir);
    const snapshot = await loadGhostSnapshot(
      resolveGhostPackage(undefined, dir),
    );

    const result = gatherGhostPackage(snapshot, { ask: "tokens" });

    expect(result.kind).toBe("menu");
    expect(result.ask).toBe("tokens");
    expect(result.diagnostics).toEqual([]);
    expect(result.instruction).toContain("ghost pull");
    expect(result.nodes).toEqual([
      { id: "asset.tokens", kind: "asset", for: "Tokens." },
      { id: "principle.rule", kind: "principle", for: "Rule." },
    ]);
    for (const key of ["contract", "coverage", "source", "next"]) {
      expect(result).not.toHaveProperty(key);
    }
    expect(JSON.stringify(result)).not.toContain("Check tokens");
    expect(snapshot.checks.size).toBe(1);
  });

  it("pulls with validation, the order asked, and no checks", async () => {
    await writePackage(dir);
    const snapshot = await loadGhostSnapshot(
      resolveGhostPackage(undefined, dir),
    );

    const result = pullGhostNodes(snapshot, {
      ids: ["principle.rule", "asset.tokens", "asset.tokens", "principle.rul"],
    });

    expect(result.requested).toEqual([
      "principle.rule",
      "asset.tokens",
      "principle.rul",
    ]);
    expect(result.ids).toEqual(["principle.rule", "asset.tokens"]);
    expect(result.missed).toEqual([
      { requested: "principle.rul", suggested: ["principle.rule"] },
    ]);
    expect(result.cover).toMatchObject({ state: "resolved", id: "cover" });
    expect(
      result.cover.state === "resolved" ? result.cover.node.body : "",
    ).toContain("Silence posture.");
    expect(result.nodes.map((node) => node.id)).toEqual([
      "principle.rule",
      "asset.tokens",
    ]);
    expect(result.nodes[1]).toEqual({
      id: "asset.tokens",
      kind: "asset",
      for: "Tokens.",
      body: "Token prose. Open materials/tokens.css before making anything.",
    });
    expect(result).not.toHaveProperty("fallback");
    expect(JSON.stringify(result)).not.toContain("Check tokens");
    expect(JSON.stringify(result)).not.toContain(":root{}");
  });

  it("pulls only the cover for an empty selection", async () => {
    await writePackage(dir);
    const snapshot = await loadGhostSnapshot(
      resolveGhostPackage(undefined, dir),
    );

    const result = pullGhostNodes(snapshot);

    expect(result.requested).toEqual([]);
    expect(result.ids).toEqual([]);
    expect(result.missed).toEqual([]);
    expect(result.cover).toMatchObject({ state: "resolved", id: "cover" });
    expect(result.nodes).toEqual([]);
    expect(result).not.toHaveProperty("fallback");
  });

  it("emits no cover text when the package declares none", async () => {
    await writePackage(dir);
    await writeFile(
      join(dir, ".ghost", "manifest.yml"),
      "schema: ghost.package/v1\nid: local\n",
    );
    const snapshot = await loadGhostSnapshot(
      resolveGhostPackage(undefined, dir),
    );

    const result = pullGhostNodes(snapshot);

    expect(result.cover).toEqual({ state: "absent" });
    expect(JSON.stringify(result)).not.toContain("ghost default");
  });

  it("throws before pull when the manifest cover is dangling", async () => {
    await writePackage(dir);
    await writeFile(
      join(dir, ".ghost", "manifest.yml"),
      "schema: ghost.package/v1\nid: local\ncover: missing\n",
    );
    const snapshot = await loadGhostSnapshot(
      resolveGhostPackage(undefined, dir),
    );

    expect(() => pullGhostNodes(snapshot)).toThrow(
      'manifest cover "missing" does not match any node',
    );
  });

  it("treats an explicit cover id as an alias, not a selection", async () => {
    await writePackage(dir);
    const snapshot = await loadGhostSnapshot(
      resolveGhostPackage(undefined, dir),
    );

    const result = pullGhostNodes(snapshot, {
      ids: ["cover", "principle.rule", "cover"],
    });

    expect(result.requested).toEqual(["principle.rule"]);
    expect(result.ids).toEqual(["principle.rule"]);
    expect(result.cover).toMatchObject({ state: "resolved", id: "cover" });
    expect(result.nodes.map((node) => node.id)).toEqual(["principle.rule"]);
  });

  it("returns no packet content when every selected id is unknown", async () => {
    await writePackage(dir);
    const snapshot = await loadGhostSnapshot(
      resolveGhostPackage(undefined, dir),
    );

    const result = pullGhostNodes(snapshot, { ids: ["principle.missing"] });

    expect(result.ids).toEqual([]);
    expect(result.missed).toHaveLength(1);
    expect(result.cover).toEqual({ state: "not-emitted", id: "cover" });
    expect(result.nodes).toEqual([]);
  });

  it("stamps events purely", () => {
    const event = stampGhostEvent(
      { event: "gather", ask: "checkout", menu: ["voice"] },
      new Date("2026-01-02T03:04:05.000Z"),
    );
    expect(event).toEqual({
      ts: "2026-01-02T03:04:05.000Z",
      event: "gather",
      ask: "checkout",
      menu: ["voice"],
    });
  });
});
