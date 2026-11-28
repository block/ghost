import {
  mkdir,
  mkdtemp,
  rm,
  symlink,
  truncate,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  inspectGhostMaterial,
  loadGhostSnapshot,
  pullGhostNodes,
} from "../src/embed/index.js";
import { resolveGhostPackage } from "../src/package.js";

const INSPECT_BYTES = 2 * 1024 * 1024;

// Include distinct beginning, middle, and ending content; compare every byte.
function textBytes(bytes: number): string {
  const middle = "日🧭é".repeat(20);
  const overhead = Buffer.byteLength(`start\n${middle}\nend`);
  return `start\n${middle}${"x".repeat(bytes - overhead)}\nend`;
}

describe("material path resolution and inspection limits", () => {
  let dir: string;
  let packageDir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ghost-material-delivery-"));
    packageDir = join(dir, ".ghost");
    await mkdir(join(packageDir, "materials"), { recursive: true });
    await writeFile(
      join(packageDir, "manifest.yml"),
      "schema: ghost.package/v1\nid: delivery-test\n",
    );
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(`${dir}-outside`, { recursive: true, force: true });
  });

  async function node(id: string, materials: string[]): Promise<void> {
    await writeFile(
      join(packageDir, `${id}.md`),
      `---\nfor: Reading references.\nmaterials:\n${materials.map((locator) => `  - ${locator}`).join("\n")}\n---\n\nRead each required reference.\n`,
    );
  }

  function snapshot() {
    return loadGhostSnapshot(resolveGhostPackage(packageDir, dir));
  }

  it("lists every declaration as a path with its tier and content kind, never contents", async () => {
    await writeFile(join(dir, "reference.txt"), "Referenced text.\n");
    await writeFile(join(packageDir, "materials", "good.txt"), "Bundled.\n");
    await writeFile(join(packageDir, "materials", "logo.png"), "png");
    await writeFile(
      join(packageDir, "materials", "font.woff2"),
      Buffer.from([0, 1, 2]),
    );
    const locators = [
      "reference.txt",
      "materials/good.txt",
      "materials/logo.png",
      "materials/font.woff2",
    ];
    await node("reference", locators);
    const packet = await pullGhostNodes(await snapshot(), {
      ids: ["reference"],
      repoRoot: dir,
    });
    expect(packet.nodes[0].materials).toEqual([
      {
        locator: "reference.txt",
        tier: "referenced",
        path: "reference.txt",
        contentKind: "text",
      },
      {
        locator: "materials/good.txt",
        tier: "bundled",
        path: ".ghost/materials/good.txt",
        contentKind: "text",
      },
      {
        locator: "materials/logo.png",
        tier: "bundled",
        path: ".ghost/materials/logo.png",
        contentKind: "image",
      },
      {
        locator: "materials/font.woff2",
        tier: "bundled",
        path: ".ghost/materials/font.woff2",
        contentKind: "binary",
      },
    ]);
    expect(packet).not.toHaveProperty("materialCounts");
    expect(packet.nodes[0]).not.toHaveProperty("declaredMaterials");
    expect(JSON.stringify(packet.nodes[0].materials)).not.toContain(
      "Referenced text",
    );
  });

  it("does not read a file of any size when pulling", async () => {
    const large = join(packageDir, "materials", "large.txt");
    await writeFile(large, "");
    await truncate(large, INSPECT_BYTES * 8);
    await node("reference", ["materials/large.txt"]);
    const packet = await pullGhostNodes(await snapshot(), {
      ids: ["reference"],
      repoRoot: dir,
    });
    expect(packet.nodes[0].materials).toEqual([
      {
        locator: "materials/large.txt",
        tier: "bundled",
        path: ".ghost/materials/large.txt",
        contentKind: "text",
      },
    ]);
  });

  it("marks missing and escaping files unavailable instead of dropping them", async () => {
    const outside = `${dir}-outside`;
    await mkdir(outside, { recursive: true });
    await writeFile(join(outside, "secret.txt"), "Secret.\n");
    await symlink(
      join(outside, "secret.txt"),
      join(packageDir, "materials", "escape.txt"),
    );
    const locators = ["materials/missing.txt", "materials/escape.txt"];
    await node("reference", locators);
    const packet = await pullGhostNodes(await snapshot(), {
      ids: ["reference"],
      repoRoot: dir,
    });
    const materials = packet.nodes[0].materials ?? [];
    expect(materials.map((material) => material.locator)).toEqual(locators);
    expect(materials[0]).toMatchObject({
      tier: "bundled",
      path: ".ghost/materials/missing.txt",
      unavailable: "matched no local file",
    });
    expect(materials[1]).toMatchObject({
      tier: "bundled",
      path: ".ghost/materials/escape.txt",
      unavailable: "resolved path escapes the repo",
    });
    expect(JSON.stringify(materials)).not.toContain("Secret");
  });

  it("lists a path shared by several nodes under each of them, cover included", async () => {
    await writeFile(
      join(packageDir, "materials", "shared.txt"),
      textBytes(16384),
    );
    await writeFile(
      join(packageDir, "manifest.yml"),
      "schema: ghost.package/v1\nid: delivery-test\ncover: cover\n",
    );
    await node("cover", ["materials/shared.txt"]);
    await node("first", ["materials/shared.txt"]);
    await node("second", ["materials/shared.txt"]);
    const packet = await pullGhostNodes(await snapshot(), {
      ids: ["second", "first"],
      repoRoot: dir,
    });
    const expected = [
      {
        locator: "materials/shared.txt",
        tier: "bundled",
        path: ".ghost/materials/shared.txt",
        contentKind: "text",
      },
    ];
    expect(packet.cover.state).toBe("resolved");
    if (packet.cover.state !== "resolved")
      throw new Error("fixture cover missing");
    expect(packet.cover.node.materials).toEqual(expected);
    expect(packet.nodes.map((entry) => entry.id)).toEqual(["second", "first"]);
    for (const entry of packet.nodes) {
      expect(entry.materials).toEqual(expected);
    }
  });

  it("leaves node bodies unmodified", async () => {
    await writeFile(join(packageDir, "materials", "a.txt"), "A.\n");
    await node("reference", ["materials/a.txt"]);
    const packet = await pullGhostNodes(await snapshot(), {
      ids: ["reference"],
      repoRoot: dir,
    });
    expect(packet.nodes[0].body).toBe("Read each required reference.");
  });

  it.each([
    INSPECT_BYTES,
    INSPECT_BYTES + 1,
  ])("inspection returns complete text or a rejection at %i bytes, never a prefix", async (bytes) => {
    const text = textBytes(bytes);
    await writeFile(join(packageDir, "materials", "inspect.txt"), text);
    await node("reference", ["materials/inspect.txt"]);
    const result = await inspectGhostMaterial(await snapshot(), {
      nodeId: "reference",
      locator: "materials/inspect.txt",
      repoRoot: dir,
    });
    if (bytes === INSPECT_BYTES) {
      expect(result).toMatchObject({
        ok: true,
        byteLength: bytes,
        contentKind: "text",
        encoding: "utf-8",
        text,
        untrusted: true,
      });
    } else {
      expect(result).toMatchObject({
        ok: false,
        byteLength: bytes,
        reason: `exceeds ${INSPECT_BYTES} byte inspect limit`,
      });
      expect(result).not.toHaveProperty("text");
    }
  });
});
