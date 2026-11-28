import { mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  lintGhostPackage,
  loadGhostPackage,
  resolveGhostPackage,
} from "../src/package.js";
import { detectFileKind } from "../src/scan/file-kind.js";
import { loadNodeFiles } from "../src/scan/node-files.js";

describe("ghost package", () => {
  let dir: string;

  beforeEach(async () => {
    dir = join(
      tmpdir(),
      `ghost-package-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );
    await mkdir(dir, { recursive: true });
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("loads a manifest-only package as an empty catalog", async () => {
    await writeManifest(dir);

    const loaded = await loadGhostPackage(resolveGhostPackage(dir));

    expect(loaded.manifest).toEqual({
      schema: "ghost.package/v1",
      id: "local",
    });
    // Only the implicit root, no authored nodes.
    expect([...loaded.catalog.nodes.keys()]).toEqual([]);
  });

  it("rejects the retired package schema", async () => {
    await writeFile(
      join(dir, "manifest.yml"),
      "schema: ghost.fingerprint-package/v1\nid: retired\n",
    );

    await expect(loadGhostPackage(resolveGhostPackage(dir))).rejects.toThrow(
      "ghost.package/v1",
    );
  });

  it("loads *.md node files into the flat catalog", async () => {
    await writeManifest(dir);
    await mkdir(join(dir, "checkout"), { recursive: true });
    await writeFile(
      join(dir, "checkout", "principle.trust.md"),
      "---\nfor: Trust at the payment moment.\n---\n\nReduce felt risk near payment.\n",
    );

    const loaded = await loadGhostPackage(resolveGhostPackage(dir));

    // id is the path; kind/slug come from the filename.
    const authored = loaded.catalog.nodes.get("checkout/principle.trust");
    expect(authored?.body).toBe("Reduce felt risk near payment.");
    expect(authored?.for).toBe("Trust at the payment moment.");
    expect(authored?.kind).toBe("principle");
    expect(authored?.slug).toBe("trust");
  });

  it("surfaces a node that fails its own schema instead of dropping it", async () => {
    await writeManifest(dir);
    await mkdir(join(dir, "features"), { recursive: true });
    // `relates` is a removed key — the node fails per-node lint and is skipped
    // while loading, but must not vanish silently.
    await writeFile(
      join(dir, "features", "index.md"),
      "---\nfor: All feature UI.\nrelates:\n  - to: core\n---\n\nFeature prose.\n",
    );

    const loaded = await loadGhostPackage(resolveGhostPackage(dir));
    // The malformed node is excluded from the catalog but retained as invalid.
    expect(loaded.catalog.nodes.has("features")).toBe(false);
    expect(loaded.invalid).toEqual([
      {
        file: "features/index.md",
        message: expect.stringContaining("relates"),
      },
    ]);

    // `validate` promotes it to a loud error keyed to the offending file.
    const report = await lintGhostPackage(dir);
    expect(report.errors).toBe(1);
    expect(report.issues[0]).toMatchObject({
      rule: "node-invalid",
      path: "features/index.md",
    });
  });

  it("does not warn about a kind prefix that no other node shares", async () => {
    await writeManifest(dir);
    await writeFile(
      join(dir, "principle.density.md"),
      "---\nfor: Density stance.\n---\n\nUse density deliberately.\n",
    );

    const report = await lintGhostPackage(dir);

    expect(report.errors).toBe(0);
    // The only warning is the undeclared cover, never a kind complaint.
    expect(report.warnings).toBe(1);
    expect(report.issues).not.toContainEqual(
      expect.objectContaining({ rule: "kind-near-miss" }),
    );
  });

  it("does not warn for a bare node name without a kind", async () => {
    await writeManifest(dir);
    await writeFile(
      join(dir, "voice.md"),
      "---\nfor: Voice.\n---\n\nSpeak plainly.\n",
    );

    const report = await lintGhostPackage(dir);

    expect(report.errors).toBe(0);
    // The only warning is the undeclared cover, never a kind complaint.
    expect(report.warnings).toBe(1);
    expect(report.issues).not.toContainEqual(
      expect.objectContaining({ rule: "kind-near-miss" }),
    );
  });

  it("warns when a node has no for payload", async () => {
    await writeManifest(dir);
    await writeFile(
      join(dir, "principle.density.md"),
      "---\n{}\n---\n\nUse density deliberately.\n",
    );

    const report = await lintGhostPackage(dir);

    expect(report.errors).toBe(0);
    // Undeclared cover + missing `for`.
    expect(report.warnings).toBe(2);
    expect(report.issues).toContainEqual(
      expect.objectContaining({
        severity: "warning",
        rule: "node-for-missing",
        path: "principle.density.md",
      }),
    );
  });

  it("rejects the context key and points to `for`", async () => {
    await writeManifest(dir);
    await writeFile(
      join(dir, "principle.density.md"),
      "---\ncontext: Density stance.\n---\n\nUse density deliberately.\n",
    );

    const report = await lintGhostPackage(dir);
    expect(report.errors).toBeGreaterThan(0);
    expect(
      report.issues.some((issue) => issue.message.includes("use `for`")),
    ).toBe(true);
  });

  it("rejects the description key and points to `for`", async () => {
    await writeManifest(dir);
    await writeFile(
      join(dir, "principle.density.md"),
      "---\ndescription: Density stance.\n---\n\nUse density deliberately.\n",
    );

    const report = await lintGhostPackage(dir);
    expect(report.errors).toBeGreaterThan(0);
    expect(
      report.issues.some((issue) => issue.message.includes("use `for`")),
    ).toBe(true);
  });

  it("does not warn about for payloads when every node has one", async () => {
    await writeManifest(dir);
    await writeFile(
      join(dir, "principle.density.md"),
      "---\nfor: Density stance.\n---\n\nUse density deliberately.\n",
    );

    const report = await lintGhostPackage(dir);

    expect(report.errors).toBe(0);
    expect(report.issues).not.toContainEqual(
      expect.objectContaining({ rule: "node-for-missing" }),
    );
  });

  it("warns when a single-node kind prefix is close to a shared one", async () => {
    await writeManifest(dir);
    await writeNodes(dir, {
      "principle.density.md": "Use density deliberately.",
      "principle.motion.md": "Move only with cause.",
      "principles.trust.md": "Reduce felt risk near payment.",
    });

    const report = await lintGhostPackage(dir);

    expect(report.errors).toBe(0);
    // Undeclared cover + near-miss kind.
    expect(report.warnings).toBe(2);
    const kindIssue = report.issues.filter(
      (issue) => issue.rule === "kind-near-miss",
    );
    expect(kindIssue).toHaveLength(1);
    expect(kindIssue[0]).toMatchObject({
      severity: "warning",
      path: "principles.trust.md",
      message: expect.stringContaining("`principles`"),
    });
    expect(kindIssue[0]?.message).toContain("`principle`");
  });

  it("does not warn about a single-node kind prefix that is not a near miss", async () => {
    await writeManifest(dir);
    await writeNodes(dir, {
      "principle.density.md": "Use density deliberately.",
      "principle.motion.md": "Move only with cause.",
      "anti-goal.hype.md": "Never sound hypey.",
    });

    const report = await lintGhostPackage(dir);

    expect(report.errors).toBe(0);
    // The only warning is the undeclared cover.
    expect(report.warnings).toBe(1);
    expect(report.issues).not.toContainEqual(
      expect.objectContaining({ rule: "kind-near-miss" }),
    );
  });

  it("does not warn about kind prefixes when every prefix is a single node", async () => {
    await writeManifest(dir);
    await writeNodes(dir, {
      "principles.density.md": "Use density deliberately.",
      "principle.motion.md": "Move only with cause.",
    });

    const report = await lintGhostPackage(dir);

    expect(report.errors).toBe(0);
    expect(report.warnings).toBe(1);
    expect(report.issues).not.toContainEqual(
      expect.objectContaining({ rule: "kind-near-miss" }),
    );
  });

  it("errors on a leftover glossary.md without reading it", async () => {
    await writeManifest(dir);
    await writeFile(
      join(dir, "glossary.md"),
      "---\nkinds:\n  - name: principle\n---\n\n# principle\n\nFloor.\n",
    );
    await writeFile(
      join(dir, "principle.density.md"),
      "---\nfor: Density stance.\n---\n\nUse density deliberately.\n",
    );

    const report = await lintGhostPackage(dir);

    expect(report.errors).toBe(1);
    expect(report.issues).toContainEqual(
      expect.objectContaining({
        severity: "error",
        rule: "glossary-retired",
        path: "glossary.md",
      }),
    );
  });

  it("errors on a `## Skeleton` section in a node", async () => {
    await writeManifest(dir);
    await writeFile(
      join(dir, "pattern.shell.md"),
      "---\nfor: Page shell.\n---\n\nShell prose.\n\n## Skeleton\n\n```html\n<main></main>\n```\n",
    );

    const report = await lintGhostPackage(dir);

    expect(report.errors).toBe(1);
    expect(report.issues).toContainEqual(
      expect.objectContaining({
        severity: "error",
        rule: "skeleton-retired",
        path: "pattern.shell.md",
      }),
    );
  });

  it("loads a node with a fenced block and no skeleton heading cleanly", async () => {
    await writeManifest(dir);
    await writeFile(
      join(dir, "pattern.shell.md"),
      "---\nfor: Page shell.\n---\n\nShell prose.\n\n```html\n<main>\n  <h1></h1>\n</main>\n```\n",
    );

    const report = await lintGhostPackage(dir);
    const loaded = await loadGhostPackage(resolveGhostPackage(dir));

    expect(report.errors).toBe(0);
    expect(report.issues).not.toContainEqual(
      expect.objectContaining({ rule: "skeleton-retired" }),
    );
    expect(loaded.catalog.nodes.get("pattern.shell")?.concrete).toBe(true);
  });

  it("loads node materials into the catalog", async () => {
    await writeManifest(dir);
    await writeFile(
      join(dir, "asset.logo.md"),
      "---\nfor: Logo.\nmaterials:\n  - brand/logo.svg\n  - brand/mark.svg\n---\n\nLogo prose.\n",
    );

    const loaded = await loadGhostPackage(resolveGhostPackage(dir));

    expect(loaded.catalog.nodes.get("asset.logo")?.materials).toEqual([
      "brand/logo.svg",
      "brand/mark.svg",
    ]);
  });

  it("reserves materials/ — bundled materials are never nodes", async () => {
    await writeManifest(dir);
    await mkdir(join(dir, "materials"), { recursive: true });
    await writeFile(
      join(dir, "materials", "asset.logo.md"),
      "---\nfor: Bundled material.\n---\n\nNot a node.\n",
    );

    const loadedFiles = await loadNodeFiles(dir);

    expect(loadedFiles.nodes).toEqual([]);
    expect(loadedFiles.invalid).toEqual([]);
  });

  it("detects files under materials/ as material artifacts", () => {
    expect(detectFileKind(join(dir, "materials", "logo.svg"), "<svg />")).toBe(
      "material",
    );
    expect(
      detectFileKind(join(dir, "nested", "materials", "token.css"), ":root{}"),
    ).toBe("material");
  });

  it("warns on dead local material locators and orphaned bundled materials", async () => {
    await writeManifest(dir);
    await mkdir(join(dir, "materials"), { recursive: true });
    await writeFile(join(dir, "materials", "claimed.txt"), "claimed\n");
    await writeFile(join(dir, "materials", "orphan.txt"), "orphan\n");
    await writeFile(
      join(dir, "asset.logo.md"),
      "---\nfor: Logo.\nmaterials:\n  - materials/claimed.txt\n  - missing/logo.svg\n---\n\nLogo prose uses materials/claimed.txt and missing/logo.svg.\n",
    );

    const report = await lintGhostPackage(dir, dir);

    expect(report.errors).toBe(0);
    // Undeclared cover + dead locator + orphaned material.
    expect(report.warnings).toBe(3);
    expect(report.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          severity: "warning",
          rule: "material-locator-dead",
          path: "asset.logo.md.materials",
          message: expect.stringContaining("missing/logo.svg"),
        }),
        expect.objectContaining({
          severity: "warning",
          rule: "material-orphaned",
          path: "materials/orphan.txt",
        }),
      ]),
    );
  });

  it("errors when a listed material is never named in the body", async () => {
    await writeManifest(dir);
    await mkdir(join(dir, "materials"), { recursive: true });
    await writeFile(join(dir, "materials", "tokens.css"), ":root {}\n");
    await writeFile(
      join(dir, "asset.tokens.md"),
      "---\nfor: Tokens.\nmaterials:\n  - materials/tokens.css\n---\n\nToken prose.\n",
    );

    const report = await lintGhostPackage(dir, dir);

    expect(report.errors).toBe(1);
    expect(report.issues).toContainEqual(
      expect.objectContaining({
        severity: "error",
        rule: "material-unnamed",
        path: "asset.tokens.md.materials",
        message: expect.stringContaining("materials/tokens.css"),
      }),
    );
  });

  it("accepts a material named in the body by its path, file name, or folder", async () => {
    await writeManifest(dir);
    await mkdir(join(dir, "materials", "fonts"), { recursive: true });
    await writeFile(join(dir, "materials", "tokens.css"), ":root {}\n");
    await writeFile(join(dir, "materials", "logo.svg"), "<svg />\n");
    await writeFile(join(dir, "materials", "fonts", "a.woff2"), "a");
    await writeFile(join(dir, "materials", "fonts", "b.woff2"), "b");
    const node = (materials: string[], body: string) =>
      `---\nfor: Reference.\nmaterials:\n${materials.map((m) => `  - ${m}`).join("\n")}\n---\n\n${body}\n`;
    await writeFile(
      join(dir, "asset.path.md"),
      node(["materials/tokens.css"], "Read materials/tokens.css first."),
    );
    await writeFile(
      join(dir, "asset.file.md"),
      node(["materials/logo.svg"], "Use logo.svg for the mark."),
    );
    await writeFile(
      join(dir, "asset.folder.md"),
      node(
        ["materials/fonts/a.woff2", "materials/fonts/b.woff2"],
        "Load the faces in materials/fonts/ as needed.",
      ),
    );

    const report = await lintGhostPackage(dir, dir);

    expect(report.errors).toBe(0);
    expect(report.issues).not.toContainEqual(
      expect.objectContaining({ rule: "material-unnamed" }),
    );
  });

  it("does not count the bare materials/ root as naming a material", async () => {
    await writeManifest(dir);
    await mkdir(join(dir, "materials"), { recursive: true });
    await writeFile(join(dir, "materials", "tokens.css"), ":root {}\n");
    await writeFile(
      join(dir, "asset.tokens.md"),
      "---\nfor: Tokens.\nmaterials:\n  - materials/tokens.css\n---\n\nSee the files in materials/ when relevant.\n",
    );

    const report = await lintGhostPackage(dir, dir);

    expect(report.issues).toContainEqual(
      expect.objectContaining({ rule: "material-unnamed" }),
    );
  });

  it("rejects glob material locators", async () => {
    await writeManifest(dir);
    await mkdir(join(dir, "materials"), { recursive: true });
    await writeFile(join(dir, "materials", "tokens.css"), ":root {}\n");
    await writeFile(
      join(dir, "asset.tokens.md"),
      "---\nfor: Tokens.\nmaterials:\n  - materials/*.css\n---\n\nToken prose.\n",
    );

    const report = await lintGhostPackage(dir, dir);

    expect(report.errors).toBe(1);
    expect(report.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          severity: "error",
          rule: "node-invalid",
          path: "asset.tokens.md",
          message: expect.stringContaining(
            "name each file explicitly; glob patterns are not supported",
          ),
        }),
      ]),
    );
  });

  it("rejects a URI material and a `{ locator, note }` material as invalid nodes", async () => {
    await writeManifest(dir);
    await writeFile(
      join(dir, "asset.url.md"),
      "---\nfor: Logo.\nmaterials:\n  - https://example.com/logo.svg\n---\n\nLogo prose.\n",
    );
    await writeFile(
      join(dir, "asset.note.md"),
      "---\nfor: Logo.\nmaterials:\n  - locator: brand/logo.svg\n    note: Approved mark\n---\n\nLogo prose.\n",
    );

    const report = await lintGhostPackage(dir);

    expect(report.errors).toBe(2);
    expect(report.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          rule: "node-invalid",
          path: "asset.url.md",
          message: expect.stringContaining("local file paths only"),
        }),
        expect.objectContaining({
          rule: "node-invalid",
          path: "asset.note.md",
          message: expect.stringContaining("bare file paths"),
        }),
      ]),
    );
  });

  it("rejects invalid material locators", async () => {
    await writeManifest(dir);
    await writeFile(
      join(dir, "asset.logo.md"),
      "---\nfor: Logo.\nmaterials:\n  - /absolute/logo.svg\n---\n\nLogo prose.\n",
    );

    const report = await lintGhostPackage(dir);

    expect(report.errors).toBe(1);
    expect(report.issues[0]).toMatchObject({
      rule: "node-invalid",
      path: "asset.logo.md",
    });
  });

  it("reserves checks/ — check files are never nodes", async () => {
    await writeManifest(dir);
    await writeFile(
      join(dir, "asset.logo.md"),
      "---\nfor: Logo.\nmaterials:\n  - brand/logo.svg\n---\n\nLogo prose uses brand/logo.svg.\n",
    );
    await writeChecks(dir, [
      [
        "logo-clearspace.md",
        "---\nname: logo-clearspace\ndescription: Logo clearspace holds.\nseverity: high\nreferences:\n  - asset.logo\n---\n\nGrade it.\n",
      ],
    ]);

    const loaded = await loadGhostPackage(resolveGhostPackage(dir));

    expect([...loaded.catalog.nodes.keys()]).toEqual(["asset.logo"]);
    expect(loaded.hasChecksDir).toBe(true);
    expect([...loaded.checks.keys()]).toEqual(["logo-clearspace"]);
    expect(loaded.invalid).toEqual([]);
    expect(loaded.invalidChecks).toEqual([]);
  });

  it("reports an absent checks/ directory without error", async () => {
    await writeManifest(dir);

    const loaded = await loadGhostPackage(resolveGhostPackage(dir));

    expect(loaded.hasChecksDir).toBe(false);
    expect(loaded.checks.size).toBe(0);
    expect(loaded.invalidChecks).toEqual([]);
  });

  it("flags a nested directory inside checks/", async () => {
    await writeManifest(dir);
    await mkdir(join(dir, "checks", "nested"), { recursive: true });

    const report = await lintGhostPackage(dir);

    expect(report.errors).toBe(1);
    expect(report.issues[0]).toMatchObject({
      rule: "check-invalid",
      path: "checks/nested",
    });
  });

  it("gives index.md the uniform id `index` — no core mapping", async () => {
    await writeManifest(dir);
    await writeFile(
      join(dir, "index.md"),
      "---\nfor: The package cover and coverage map.\n---\n\nFront door prose.\n",
    );
    await mkdir(join(dir, "email"), { recursive: true });
    await writeFile(
      join(dir, "email", "index.md"),
      "---\nfor: Email surface.\n---\n\nEmail.\n",
    );

    const loaded = await loadGhostPackage(resolveGhostPackage(dir));

    // The id rule is uniform: path minus .md.
    expect([...loaded.catalog.nodes.keys()]).toEqual(["email/index", "index"]);
    expect(loaded.catalog.nodes.get("index")?.slug).toBe("index");
    expect(loaded.catalog.nodes.get("index")?.kind).toBeUndefined();
  });

  it("rejects retired plugin declarations", async () => {
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, "manifest.yml"),
      "schema: ghost.package/v1\nid: local\nplugins:\n  - retired\n",
    );

    const report = await lintGhostPackage(dir);

    expect(report.errors).toBe(1);
    expect(report.issues[0]).toMatchObject({
      rule: "schema/unrecognized_keys",
      path: "manifest.yml",
    });
  });

  it("reports a missing manifest", async () => {
    await writeFile(join(dir, "index.md"), "---\n---\n\nRoot prose.\n");

    const report = await lintGhostPackage(dir);

    expect(report.errors).toBe(1);
    expect(report.issues[0]).toMatchObject({
      rule: "package-artifact-missing",
      path: "manifest.yml",
    });
  });
});

async function writeManifest(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, "manifest.yml"),
    "schema: ghost.package/v1\nid: local\n",
  );
}

async function writeChecks(
  dir: string,
  checks: Array<[string, string]>,
): Promise<void> {
  const checksDir = join(dir, "checks");
  await mkdir(checksDir, { recursive: true });
  for (const [name, content] of checks) {
    await writeFile(join(checksDir, name), content);
  }
}

async function writeNodes(
  dir: string,
  nodes: Record<string, string>,
): Promise<void> {
  for (const [file, body] of Object.entries(nodes)) {
    await writeFile(join(dir, file), `---\nfor: ${body}\n---\n\n${body}\n`);
  }
}
