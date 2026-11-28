import { mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  gatherGhostPackage,
  inspectGhostMaterial,
  loadGhostSnapshot,
  pullGhostNodes,
  stampGhostEvent,
} from "../src/embed/index.js";
import type { GhostEmbedSnapshot } from "../src/embed/types.js";
import type { GhostMaterial } from "../src/ghost-core/index.js";
import { resolveGhostPackage } from "../src/package.js";

function withDeclaredMaterial(
  snapshot: GhostEmbedSnapshot,
  nodeId: string,
  material: GhostMaterial,
): GhostEmbedSnapshot {
  const node = snapshot.catalog.nodes.get("asset.tokens");
  if (node === undefined) throw new Error("missing fixture node");
  return {
    ...snapshot,
    catalog: {
      nodes: new Map(snapshot.catalog.nodes).set(nodeId, {
        ...node,
        id: nodeId,
        materials: [material],
      }),
    },
  };
}

async function writePackage(dir: string): Promise<void> {
  await mkdir(join(dir, ".ghost", "materials"), { recursive: true });
  await mkdir(join(dir, "brand"), { recursive: true });
  await writeFile(
    join(dir, ".ghost", "manifest.yml"),
    "schema: ghost.package/v1\nid: local\ncover: cover\n",
  );
  await writeFile(
    join(dir, ".ghost", "cover.md"),
    "---\nfor: Cover.\n---\n\nSilence posture.\n",
  );
  await writeFile(join(dir, ".ghost", "materials", "tokens.css"), ":root{}\n");
  await writeFile(join(dir, "brand", "voice.txt"), "Plain.\n");
  await writeFile(join(dir, "brand", "alt-a.txt"), "Alt A.\n");
  await writeFile(join(dir, "brand", "alt-b.txt"), "Alt B.\n");
  await writeFile(join(dir, "brand", "bad.md"), Buffer.from([0xff]));
  await writeFile(join(dir, "brand", "mark.png"), Buffer.from([0, 1, 2]));
  await writeFile(
    join(dir, ".ghost", "asset.tokens.md"),
    [
      "---",
      "for: Tokens.",
      "materials:",
      "  - materials/tokens.css",
      "  - brand/voice.txt",
      "  - brand/alt-a.txt",
      "  - brand/alt-b.txt",
      "  - brand/bad.md",
      "  - brand/growing.txt",
      "---",
      "",
      "Token prose. Open materials/tokens.css and brand/voice.txt before",
      "making anything; brand/alt-a.txt, brand/alt-b.txt, brand/bad.md and",
      "brand/growing.txt are optional references.",
    ].join("\n"),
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

  it("gathers complete selectable menu and coverage, and separates checks", async () => {
    await writePackage(dir);
    const snapshot = await loadGhostSnapshot(
      resolveGhostPackage(undefined, dir),
    );

    const result = gatherGhostPackage(snapshot, { ask: "tokens" });

    expect(result.ask).toBe("tokens");
    expect(result.nodes.map((node) => node.id)).toEqual([
      "asset.tokens",
      "principle.rule",
    ]);
    expect(result.coverage).toEqual({
      nodes: 2,
      concrete: 1,
      payloads: { materials: 1, fencedExamples: 0 },
      withoutFor: 0,
    });
    expect(result.nodes.map((node) => node.kind)).toEqual([
      "asset",
      "principle",
    ]);
    expect(result).not.toHaveProperty("kinds");
    expect(result.coverage.payloads).not.toHaveProperty("skeletons");
    expect(result.nodes.some((node) => "hasSkeleton" in node)).toBe(false);
    expect(result.contract.ifNoneApply).toContain("bare `ghost pull`");
    expect(result.contract.noAsk).toEqual(expect.any(String));
    expect(result.contract.selection.instruction).not.toContain("context.*");
    expect(JSON.stringify(result)).not.toContain("Check tokens");
    expect(snapshot.checks.size).toBe(1);
  });

  it("pulls with validation, order, material paths, and no checks", async () => {
    await writePackage(dir);
    const snapshot = await loadGhostSnapshot(
      resolveGhostPackage(undefined, dir),
    );

    const result = await pullGhostNodes(snapshot, {
      ids: ["principle.rule", "asset.tokens", "asset.tokens", "principle.rul"],
      repoRoot: dir,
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
      "asset.tokens",
      "principle.rule",
    ]);
    expect(result.nodes[0].body).toContain("Token prose.");
    expect(result).not.toHaveProperty("skeletons");
    expect(result).not.toHaveProperty("materialCounts");
    expect(result.fallback).toMatchObject({ source: "ghost-default" });
    expect(result.nodes[0].materials).toEqual([
      {
        locator: "materials/tokens.css",
        tier: "bundled",
        path: ".ghost/materials/tokens.css",
        contentKind: "text",
      },
      {
        locator: "brand/voice.txt",
        tier: "referenced",
        path: "brand/voice.txt",
        contentKind: "text",
      },
      {
        locator: "brand/alt-a.txt",
        tier: "referenced",
        path: "brand/alt-a.txt",
        contentKind: "text",
      },
      {
        locator: "brand/alt-b.txt",
        tier: "referenced",
        path: "brand/alt-b.txt",
        contentKind: "text",
      },
      {
        locator: "brand/bad.md",
        tier: "referenced",
        path: "brand/bad.md",
        contentKind: "text",
      },
      {
        locator: "brand/growing.txt",
        tier: "referenced",
        path: "brand/growing.txt",
        contentKind: "text",
        unavailable: "matched no local file",
      },
    ]);
    expect(result.nodes[1]).not.toHaveProperty("materials");
    expect(JSON.stringify(result)).not.toContain("Check tokens");
  });

  it("pulls only cover and fallback for an empty selection", async () => {
    await writePackage(dir);
    const snapshot = await loadGhostSnapshot(
      resolveGhostPackage(undefined, dir),
    );

    const result = await pullGhostNodes(snapshot, { repoRoot: dir });

    expect(result.requested).toEqual([]);
    expect(result.ids).toEqual([]);
    expect(result.missed).toEqual([]);
    expect(result.cover).toMatchObject({ state: "resolved", id: "cover" });
    expect(result.nodes).toEqual([]);
    expect(result.fallback?.body).toContain("ordinary reasoning");
  });

  it("omits default fallback when the cover authors uncovered-guidance policy", async () => {
    await writePackage(dir);
    await writeFile(
      join(dir, ".ghost", "cover.md"),
      "---\nfor: Cover.\n---\n\nSilence posture.\n\n## If no guidance applies\n\nUse authored policy.\n",
    );
    const snapshot = await loadGhostSnapshot(
      resolveGhostPackage(undefined, dir),
    );

    const result = await pullGhostNodes(snapshot, { repoRoot: dir });

    expect(result.cover).toMatchObject({ state: "resolved", id: "cover" });
    expect(result.fallback).toBeUndefined();
    expect(
      result.cover.state === "resolved" ? result.cover.node.body : "",
    ).toContain("Use authored policy.");
  });

  it("lists a material shared by the cover and a node under each, bodies unmodified", async () => {
    await writePackage(dir);
    await writeFile(
      join(dir, ".ghost", "cover.md"),
      "---\nfor: Cover.\nmaterials:\n  - materials/tokens.css\n---\n\nCover prose names materials/tokens.css.\n",
    );
    await writeFile(
      join(dir, ".ghost", "principle.rule.md"),
      "---\nfor: Rule.\nmaterials:\n  - materials/tokens.css\n---\n\nRule prose names materials/tokens.css.\n",
    );
    const snapshot = await loadGhostSnapshot(
      resolveGhostPackage(undefined, dir),
    );

    const result = await pullGhostNodes(snapshot, {
      ids: ["principle.rule"],
      repoRoot: dir,
    });

    const expected = [
      {
        locator: "materials/tokens.css",
        tier: "bundled",
        path: ".ghost/materials/tokens.css",
        contentKind: "text",
      },
    ];
    expect(result.cover.state).toBe("resolved");
    if (result.cover.state !== "resolved") throw new Error("missing cover");
    expect(result.cover.node.materials).toEqual(expected);
    expect(result.cover.node.body).toBe(
      "Cover prose names materials/tokens.css.",
    );
    expect(result.nodes[0].materials).toEqual(expected);
    expect(result.nodes[0].body).toBe("Rule prose names materials/tokens.css.");
    expect(JSON.stringify(result)).not.toContain(":root{}");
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

    await expect(pullGhostNodes(snapshot, { repoRoot: dir })).rejects.toThrow(
      'manifest cover "missing" does not match any node',
    );
  });

  it("treats an explicit cover id as an alias, not a selection", async () => {
    await writePackage(dir);
    const snapshot = await loadGhostSnapshot(
      resolveGhostPackage(undefined, dir),
    );

    const result = await pullGhostNodes(snapshot, {
      ids: ["cover", "principle.rule", "cover"],
      repoRoot: dir,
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

    const result = await pullGhostNodes(snapshot, {
      ids: ["principle.missing"],
      repoRoot: dir,
    });

    expect(result.ids).toEqual([]);
    expect(result.missed).toHaveLength(1);
    expect(result.cover).toEqual({ state: "not-emitted", id: "cover" });
    expect(result.fallback).toBeUndefined();
    expect(result.nodes).toEqual([]);
  });

  it("lists an unknown-extension file as a path and still inspects its text", async () => {
    await writePackage(dir);
    await writeFile(join(dir, "brand", "tokens.yml"), "color: green\n");
    const baseSnapshot = await loadGhostSnapshot(
      resolveGhostPackage(undefined, dir),
    );
    const snapshot = withDeclaredMaterial(
      baseSnapshot,
      "asset.yaml",
      "brand/tokens.yml",
    );

    const result = await pullGhostNodes(snapshot, {
      ids: ["asset.yaml"],
      repoRoot: dir,
    });

    expect(result.nodes[0]?.materials).toEqual([
      {
        locator: "brand/tokens.yml",
        tier: "referenced",
        path: "brand/tokens.yml",
        contentKind: "binary",
      },
    ]);

    const inspected = await inspectGhostMaterial(snapshot, {
      nodeId: "asset.yaml",
      locator: "brand/tokens.yml",
      repoRoot: dir,
      policy: { local: "bundled-and-referenced" },
    });
    expect(inspected).toMatchObject({
      ok: true,
      contentKind: "text",
      mime: "application/octet-stream",
      text: "color: green\n",
      untrusted: true,
    });
  });

  it("inspects only declared contained locators under explicit host policy", async () => {
    await writePackage(dir);
    const snapshot = await loadGhostSnapshot(
      resolveGhostPackage(undefined, dir),
    );

    const bundled = await inspectGhostMaterial(snapshot, {
      nodeId: "asset.tokens",
      locator: "materials/tokens.css",
      repoRoot: dir,
    });
    expect(bundled).toMatchObject({
      ok: true,
      contentKind: "text",
      text: ":root{}\n",
      untrusted: true,
    });

    const referencedDefault = await inspectGhostMaterial(snapshot, {
      nodeId: "asset.tokens",
      locator: "brand/voice.txt",
      repoRoot: dir,
    });
    expect(referencedDefault).toMatchObject({
      ok: false,
      reason: "referenced material inspection is disabled by policy",
    });

    const referencedAllowed = await inspectGhostMaterial(snapshot, {
      nodeId: "asset.tokens",
      locator: "brand/voice.txt",
      repoRoot: dir,
      policy: { local: "bundled-and-referenced" },
    });
    expect(referencedAllowed).toMatchObject({
      ok: true,
      contentKind: "text",
      text: "Plain.\n",
      untrusted: true,
    });

    const image = await inspectGhostMaterial(
      withDeclaredMaterial(snapshot, "asset.image", "brand/mark.png"),
      {
        nodeId: "asset.image",
        locator: "brand/mark.png",
        repoRoot: dir,
        policy: { local: "bundled-and-referenced" },
      },
    );
    expect(image).toMatchObject({
      ok: true,
      contentKind: "image",
      untrusted: true,
    });

    const schemeRejected = await inspectGhostMaterial(snapshot, {
      nodeId: "asset.tokens",
      locator: "https://example.com/brand-kit",
      repoRoot: dir,
      policy: { local: "bundled-and-referenced" },
    });
    expect(schemeRejected).toMatchObject({
      ok: false,
      reason:
        "materials take local file paths only; name an external resource in the node body instead",
    });
    expect(schemeRejected).not.toHaveProperty("tier");

    const globRejected = await inspectGhostMaterial(snapshot, {
      nodeId: "asset.tokens",
      locator: "brand/alt-*.txt",
      repoRoot: dir,
      policy: { local: "bundled-and-referenced" },
    });
    expect(globRejected).toMatchObject({
      ok: false,
      reason:
        "material paths must name each file explicitly; glob patterns are not supported",
    });

    const explicitMatch = await inspectGhostMaterial(snapshot, {
      nodeId: "asset.tokens",
      locator: "brand/alt-a.txt",
      repoRoot: dir,
      policy: { local: "bundled-and-referenced" },
    });
    expect(explicitMatch).toMatchObject({
      ok: true,
      tier: "referenced",
      path: "brand/alt-a.txt",
      text: "Alt A.\n",
    });

    const mimeRejected = await inspectGhostMaterial(snapshot, {
      nodeId: "asset.tokens",
      locator: "materials/tokens.css",
      repoRoot: dir,
      policy: { allowedMimeTypes: ["image/*"] },
    });
    expect(mimeRejected).toMatchObject({
      ok: false,
      tier: "bundled",
      mime: "text/css",
      reason: "MIME type text/css is not allowed by policy",
    });

    const statSizeRejected = await inspectGhostMaterial(snapshot, {
      nodeId: "asset.tokens",
      locator: "brand/voice.txt",
      repoRoot: dir,
      policy: { local: "bundled-and-referenced", maxBytes: 3 },
    });
    expect(statSizeRejected).toMatchObject({
      ok: false,
      tier: "referenced",
      byteLength: "Plain.\n".length,
      reason: "exceeds 3 byte inspect limit",
    });

    const invalidUtf8 = await inspectGhostMaterial(snapshot, {
      nodeId: "asset.tokens",
      locator: "brand/bad.md",
      repoRoot: dir,
      policy: { local: "bundled-and-referenced" },
    });
    expect(invalidUtf8).toMatchObject({
      ok: false,
      tier: "referenced",
      mime: "text/markdown",
      reason: "not valid UTF-8 text",
    });

    const undeclared = await inspectGhostMaterial(snapshot, {
      nodeId: "asset.tokens",
      locator: "brand/mark.png",
      repoRoot: dir,
      policy: { local: "bundled-and-referenced" },
    });
    expect(undeclared).toMatchObject({
      ok: false,
      reason: "locator is not declared by node",
    });
  });

  it("rejects declared traversal and absolute material locators", async () => {
    await writePackage(dir);
    await writeFile(
      join(dir, ".ghost", "asset.traversal.md"),
      "---\nfor: Traversal.\nmaterials:\n  - ../outside.txt\n---\n\nTraversal prose.\n",
    );
    await writeFile(
      join(dir, ".ghost", "asset.absolute.md"),
      `---\nfor: Absolute.\nmaterials:\n  - ${join(dir, "brand", "voice.txt")}\n---\n\nAbsolute prose.\n`,
    );
    const baseSnapshot = await loadGhostSnapshot(
      resolveGhostPackage(undefined, dir),
    );
    const snapshot = withDeclaredMaterial(
      withDeclaredMaterial(baseSnapshot, "asset.traversal", "../outside.txt"),
      "asset.absolute",
      join(dir, "brand", "voice.txt"),
    );

    const traversal = await inspectGhostMaterial(snapshot, {
      nodeId: "asset.traversal",
      locator: "../outside.txt",
      repoRoot: dir,
      policy: { local: "bundled-and-referenced" },
    });
    expect(traversal).toMatchObject({
      ok: false,
      reason: "material paths must not escape the repo with '..'",
    });

    const absoluteLocator = join(dir, "brand", "voice.txt");
    const absolute = await inspectGhostMaterial(snapshot, {
      nodeId: "asset.absolute",
      locator: absoluteLocator,
      repoRoot: dir,
      policy: { local: "bundled-and-referenced" },
    });
    expect(absolute).toMatchObject({
      ok: false,
      reason: "material paths must be repo-relative, not absolute paths",
    });
  });

  it("allows a material under a symlinked lexical repo root", async () => {
    await writePackage(dir);
    const symlinkRoot = `${dir}-link`;
    await symlink(dir, symlinkRoot, "dir");
    try {
      const snapshot = await loadGhostSnapshot(
        resolveGhostPackage(undefined, symlinkRoot),
      );

      const material = await inspectGhostMaterial(snapshot, {
        nodeId: "asset.tokens",
        locator: "materials/tokens.css",
        repoRoot: symlinkRoot,
      });
      expect(material).toMatchObject({
        ok: true,
        path: ".ghost/materials/tokens.css",
        text: ":root{}\n",
      });
    } finally {
      await rm(symlinkRoot, { recursive: true, force: true });
    }
  });

  it("rejects a symlinked file inside the repo when the target escapes", async () => {
    await writePackage(dir);
    const outsideDir = `${dir}-outside`;
    await mkdir(outsideDir, { recursive: true });
    await writeFile(join(outsideDir, "secret.txt"), "outside\n");
    await symlink(
      join(outsideDir, "secret.txt"),
      join(dir, "brand", "escape.txt"),
    );
    await writeFile(
      join(dir, ".ghost", "asset.escape.md"),
      "---\nfor: Escape.\nmaterials:\n  - brand/escape.txt\n---\n\nEscape prose.\n",
    );
    try {
      const snapshot = await loadGhostSnapshot(
        resolveGhostPackage(undefined, dir),
      );

      const escaped = await inspectGhostMaterial(snapshot, {
        nodeId: "asset.escape",
        locator: "brand/escape.txt",
        repoRoot: dir,
        policy: { local: "bundled-and-referenced" },
      });
      expect(escaped).toMatchObject({
        ok: false,
        tier: "referenced",
        reason: "resolved material path escapes repo",
      });

      const pulled = await pullGhostNodes(snapshot, {
        ids: ["asset.escape"],
        repoRoot: dir,
      });
      expect(pulled.nodes[0]?.materials).toContainEqual(
        expect.objectContaining({
          locator: "brand/escape.txt",
          tier: "referenced",
          unavailable: "resolved path escapes the repo",
        }),
      );
    } finally {
      await rm(outsideDir, { recursive: true, force: true });
    }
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
