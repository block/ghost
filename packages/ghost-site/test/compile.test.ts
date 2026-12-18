import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runInit, runSync, startServer } from "../ghost-site.mjs";
import {
  compilePackage,
  normalizeGitRemoteToWebBase,
} from "../lib/compile.mjs";
import {
  extractAssets,
  sanitizeHtmlExample,
  sanitizeSvgDocument,
} from "../lib/extract-assets.mjs";
import { contrastRatio, extractTokens } from "../lib/extract-tokens.mjs";
import { renderStarterTheme } from "./render-harness.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const DOCS_GHOST_PKG = path.join(REPO_ROOT, "apps/docs/.ghost");
const TEMP_DIRS: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  TEMP_DIRS.push(dir);
  return dir;
}

afterEach(() => {
  while (TEMP_DIRS.length > 0) {
    const dir = TEMP_DIRS.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("ghost-site compiler and CLI", () => {
  it("compiles the checked-in apps/docs/.ghost package cleanly", async () => {
    const outDir = makeTempDir("ghost-site-docs-");
    const result = await compilePackage({
      packageDir: DOCS_GHOST_PKG,
      outDir,
    });

    expect(result.brandData.schema).toBe("ghost-site.brand-data/v1");
    expect(result.brandData.packageMeta.nodeCount).toBeGreaterThan(0);
    expect(result.brandData.overview.title.length).toBeGreaterThan(0);
    expect(fs.existsSync(path.join(outDir, "generated/brand-data.json"))).toBe(
      true,
    );
    expect(fs.existsSync(path.join(outDir, "generated/brand-tokens.css"))).toBe(
      true,
    );
    // Every node carries sourceFile and rawMarkdown; inside this git repo sourceUrl resolves too
    const anyNode =
      result.brandData.overview.nodes[0] ||
      result.brandData.chapters[0]?.nodes[0];
    expect(anyNode?.sourceFile).toMatch(/\.md$/);
    expect(anyNode?.rawMarkdown.length).toBeGreaterThan(0);
    expect(anyNode?.sourceUrl).toMatch(
      /^https:\/\/github\.com\/block\/ghost\/blob\/.+\/apps\/docs\/\.ghost\//,
    );

    // Declared repo-relative stylesheets (apps/docs/src/styles/marked-doc.css, etc.)
    // are resolved inside the repository root and merged into one default direction.
    expect(result.brandData.tokens.sources).toContain(
      "apps/docs/src/styles/marked-doc.css",
    );
    expect(result.brandData.tokens.directions).toHaveLength(1);
    expect(result.brandData.tokens.directions[0].id).toBe("default");

    // Render starter-theme and verify the palette swatches and monospace specimen render.
    const { document } = await renderStarterTheme(result.brandData);
    const swatchCards = document.querySelectorAll("article.swatch-card");
    expect(swatchCards.length).toBeGreaterThan(0);
    const swatchText = swatchCards.map((c) => c.textContent).join("\n");
    expect(swatchText).toContain("#16150F");
    expect(swatchText).toContain("#F4E97B");

    const specimenCards = document.querySelectorAll(
      "article.type-specimen-card",
    );
    expect(specimenCards.length).toBeGreaterThan(0);
    const specimenText = specimenCards.map((c) => c.textContent).join("\n");
    expect(specimenText).toMatch(/ui-monospace|SF Mono|monospace/i);

    // Declared repo-relative stylesheet escaping repoRoot is ignored.
    const outsideDir = makeTempDir("ghost-site-outside-css-");
    const escapedCss = path.join(outsideDir, "escaped.css");
    fs.writeFileSync(escapedCss, ":root { --escaped-token: #deadbe; }\n");
    const relEscape = path
      .relative(REPO_ROOT, escapedCss)
      .split(path.sep)
      .join("/");
    const isolatedTokens = extractTokens({
      packageDir: DOCS_GHOST_PKG,
      repoRoot: REPO_ROOT,
      nodes: [
        {
          id: "visual-system",
          materials: [{ locator: relEscape, note: "" }],
        },
      ],
    });
    expect(JSON.stringify(isolatedTokens)).not.toContain("#deadbe");
  });

  it("compiles modern ghost.package/v1 paired cascade with universal standards, CSS tokens, and collapsed Skeleton", async () => {
    const root = makeTempDir("ghost-site-modern-");
    const brandPkg = path.join(root, "brand-pkg");
    const universalPkg = path.join(root, "universal-pkg");
    const outDir = path.join(root, "site");
    fs.mkdirSync(path.join(brandPkg, "materials"), { recursive: true });
    fs.mkdirSync(path.join(brandPkg, "checks"), { recursive: true });
    fs.mkdirSync(universalPkg, { recursive: true });

    fs.writeFileSync(
      path.join(brandPkg, "manifest.yml"),
      [
        "schema: ghost.package/v1",
        "id: northwind-studio",
        'universal: "0.36.0"',
        "core:",
        "  - core.overview",
      ].join("\n"),
    );
    fs.writeFileSync(
      path.join(brandPkg, "core.overview.md"),
      [
        "---",
        "for: every surface",
        "---",
        "# Northwind Studio",
        "",
        "Northwind Studio builds calm architectural instruments for precision work.",
        "",
        "## Skeleton",
        "",
        "Draft questions still open.",
      ].join("\n"),
    );
    fs.writeFileSync(
      path.join(brandPkg, "foundation.color.md"),
      [
        "---",
        "for: choosing color",
        "requires:",
        "  - core.overview",
        "materials:",
        "  - materials/tokens.css",
        "---",
        "Ground stays warm alabaster `#f7f5f0`, ink is deep slate `#1b242c`, accent is cobalt `#1e56a0`.",
      ].join("\n"),
    );
    fs.writeFileSync(
      path.join(brandPkg, "materials/tokens.css"),
      [
        ":root {",
        "  --color-bg: #f7f5f0;",
        "  --color-ink: #1b242c;",
        "  --color-accent: #1e56a0;",
        '  --font-display: "Instrument Serif", Georgia, serif;',
        '  --font-body: "Inter", sans-serif;',
        "  --type-scale-hero: 48px;",
        "  --type-scale-body: 16px;",
        "  --font-weight-regular: 400;",
        "  --font-weight-semibold: 600;",
        "}",
      ].join("\n"),
    );
    fs.writeFileSync(
      path.join(brandPkg, "checks/secret.md"),
      "---\nreferences:\n  - foundation.color\n---\nNever publish checks.",
    );

    fs.writeFileSync(
      path.join(universalPkg, "manifest.yml"),
      'schema: ghost.package/v1\nid: universal-standards\nversion: "0.36.0"\n',
    );
    fs.writeFileSync(
      path.join(universalPkg, "standard.contrast.md"),
      "---\nfor: every surface\n---\nMaintain WCAG AA contrast (4.5:1 for body text).",
    );

    const { brandData } = await compilePackage({
      packageDir: brandPkg,
      universalDir: universalPkg,
      outDir,
    });

    expect(brandData.packageMeta.schema).toBe("ghost.package/v1");
    expect(brandData.packageMeta.mode).toBe("cascade");
    expect(brandData.packageMeta.universalNodeCount).toBe(1);
    expect(brandData.overview.title).toBe("Northwind Studio");

    const overviewNode = brandData.overview.nodes[0];
    expect(
      overviewNode.sections.agentSpecs.map(
        (s: { heading: string }) => s.heading,
      ),
    ).toContain("Skeleton");

    const colorNode = brandData.chapters
      .flatMap((g) => g.nodes)
      .find((n) => n.id === "foundation.color");
    expect(colorNode).toBeTruthy();
    expect(colorNode?.requires[0].id).toBe("core.overview");
    expect(
      brandData.standards.nodes.some((n) => n.id === "standard.contrast"),
    ).toBe(true);
    expect(JSON.stringify(brandData).includes("Never publish checks")).toBe(
      false,
    );

    // Declared CSS type scale and weights are extracted strictly from tokens.css
    expect(brandData.tokens.typeScale.length).toBeGreaterThanOrEqual(2);
    expect(brandData.tokens.typeWeights.length).toBeGreaterThanOrEqual(2);
  });

  it("loads nested guidance, list-valued frontmatter, fenced headings, and standards prerequisites with live page anchors", async () => {
    const root = makeTempDir("ghost-site-nested-");
    const brandPkg = path.join(root, "brand-pkg");
    const universalPkg = path.join(root, "universal-pkg");
    const outDir = path.join(root, "site");
    fs.mkdirSync(path.join(brandPkg, "surfaces"), { recursive: true });
    fs.mkdirSync(path.join(universalPkg, "standards"), { recursive: true });

    fs.writeFileSync(
      path.join(brandPkg, "manifest.yml"),
      [
        "schema: ghost.package/v1",
        "id: northwind-nested",
        'universal: "0.36.0"',
        "core:",
        "- core.overview",
      ].join("\n"),
    );
    fs.writeFileSync(
      path.join(brandPkg, "core.overview.md"),
      [
        "---",
        "for: every surface",
        "---",
        "# Northwind Nested",
        "",
        "Nested guidance test package.",
      ].join("\n"),
    );
    fs.writeFileSync(
      path.join(brandPkg, "surfaces/foundation.email.md"),
      [
        "---",
        "for: transactional email layout",
        "requires:",
        "- core.overview",
        "- standards/contrast",
        "tags:",
        "- email",
        "- layout",
        "audiences: [designers, engineers]",
        "---",
        "# Email Layout",
        "",
        "Keep transactional email columns under 600px.",
        "",
        "```markdown",
        "## Skeleton",
        "",
        "This heading sits inside a code fence and must remain in main prose.",
        "```",
        "",
        "## Rules",
        "",
        "- Use one primary call to action per message.",
      ].join("\n"),
    );

    fs.writeFileSync(
      path.join(universalPkg, "manifest.yml"),
      'schema: ghost.package/v1\nid: universal-nested\nversion: "0.36.0"\n',
    );
    fs.writeFileSync(
      path.join(universalPkg, "standards/contrast.md"),
      [
        "---",
        "for: every surface",
        "---",
        "# Contrast Floor",
        "",
        "Maintain at least 4.5:1 contrast for body copy.",
      ].join("\n"),
    );

    // Paired-package validation rejects compiling a package that declares `universal` without --universal
    await expect(
      compilePackage({ packageDir: brandPkg, outDir }),
    ).rejects.toThrow(/--universal/);

    const { brandData } = await compilePackage({
      packageDir: brandPkg,
      universalDir: universalPkg,
      outDir,
    });

    const emailNode = brandData.chapters
      .flatMap((g) => g.nodes)
      .find((n) => n.id === "surfaces/foundation.email");
    expect(emailNode).toBeTruthy();
    expect(emailNode?.sourceFile).toBe("surfaces/foundation.email.md");
    expect(emailNode?.kind).toBe("foundation");
    expect(emailNode?.requires.map((r: { id: string }) => r.id)).toEqual([
      "core.overview",
      "standards/contrast",
    ]);
    // Fenced `## Skeleton` stayed inside main prose instead of splitting into agentSpecs
    expect(emailNode?.sections.agentSpecs).toEqual([]);
    expect(
      emailNode?.sections.main.some((s: { body: string }) =>
        s.body.includes("## Skeleton"),
      ),
    ).toBe(true);

    // Render starter-theme and assert prerequisites resolve to real DOM anchors
    const { document } = await renderStarterTheme(brandData);
    const chips = document.querySelectorAll("a.requires-chip");
    const stdChip = chips.find((a) => a.href === "#node-standards-contrast");
    expect(stdChip).toBeTruthy();
    const stdAnchor = document.getElementById("node-standards-contrast");
    expect(stdAnchor).toBeTruthy();
    expect(stdAnchor?.tagName).toBe("ARTICLE");
    expect(stdAnchor?.textContent).toContain("Contrast Floor");

    // Overview core prerequisite also resolves to a live anchor
    const coreChip = chips.find((a) => a.href === "#node-core-overview");
    expect(coreChip).toBeTruthy();
    expect(document.getElementById("node-core-overview")).toBeTruthy();
    expect(document.querySelector(".home-quadrants")).toBeNull();
    const shortcut = document.querySelector(".home-chapter-pill");
    expect(shortcut?.getAttribute("href")).toBe("#kind-foundation");
    expect(document.getElementById("kind-foundation")).toBeTruthy();

    const materials = path.join(brandPkg, "materials");
    fs.mkdirSync(materials);
    fs.writeFileSync(
      path.join(materials, "icons.json"),
      JSON.stringify({
        mode: "variable-font",
        fontFamily: "sans-serif",
        glyphs: ["+", "−", "×", "÷"].map((glyph, i) => ({
          id: `math-${i}`,
          glyph,
        })),
      }),
    );
    const withIcons = await compilePackage({
      packageDir: brandPkg,
      universalDir: universalPkg,
      outDir,
    });
    const iconView = await renderStarterTheme(withIcons.brandData);
    expect(
      iconView.document.querySelector(".home-icon-cell")?.textContent,
    ).toBe("+");
  });

  it("keeps reference colors and prose out of explicit site color roles", async () => {
    const packageDir = makeTempDir("ghost-site-role-pkg-");
    const outDir = makeTempDir("ghost-site-role-out-");
    const materials = path.join(packageDir, "materials");
    fs.mkdirSync(materials);
    fs.writeFileSync(
      path.join(packageDir, "manifest.yml"),
      "schema: ghost.package/v1\nid: role-test\ncover: brand\n",
    );
    const brandPath = path.join(packageDir, "brand.md");
    fs.writeFileSync(
      brandPath,
      "---\nfor: brand\n---\n# Role Test\n\nBackground #000000.\nAccent #004bff.\n",
    );
    const prose = await compilePackage({ packageDir, outDir });
    expect(prose.brandData.tokens.themeVars.default).toMatchObject({
      "--brand-bg": "#f8f8f6",
      "--brand-accent": "#004bff",
    });

    const backgrounds = ["#000000", "#191919", "#ffffff", "#004bff"];
    const tokenPath = path.join(materials, "tokens.json");
    const writeTokens = () =>
      fs.writeFileSync(
        tokenPath,
        JSON.stringify({
          color: {
            brand: {
              blue: { hex: "#004bff", role: "Accent fill on accent surfaces." },
            },
            backgrounds,
            contrastPairs: [{ background: "#000000", text: "#ffffff" }],
          },
        }),
      );
    writeTokens();
    const { brandData, cssPath } = await compilePackage({ packageDir, outDir });
    const vars = brandData.tokens.themeVars.default;
    expect(vars).toMatchObject({
      "--brand-bg": "#ffffff",
      "--brand-surface": "#f4f4f5",
      "--brand-accent": "#004bff",
    });
    const values = brandData.tokens.directions[0].groups.flatMap((group) =>
      group.swatches.map((swatch) => swatch.hex),
    );
    expect(values).toEqual(expect.arrayContaining(backgrounds));
    const css = fs.readFileSync(cssPath, "utf8");
    for (const [key, value] of Object.entries(vars)) {
      expect(css).toContain(`${key}: ${value};`);
    }

    backgrounds.reverse();
    writeTokens();
    const reordered = await compilePackage({ packageDir, outDir });
    expect(reordered.brandData.tokens.themeVars.default).toEqual(vars);
  });

  it("extracts multi-direction palettes, HTML examples, and bundled fonts from JSON tokens", async () => {
    const root = makeTempDir("ghost-site-directions-");
    const pkg = path.join(root, "pkg");
    const outDir = path.join(root, "site");
    fs.mkdirSync(path.join(pkg, "materials/exemplars"), { recursive: true });
    fs.mkdirSync(path.join(pkg, "materials/fonts"), { recursive: true });

    fs.writeFileSync(
      path.join(pkg, "manifest.yml"),
      "schema: ghost.package/v1\nid: meridian-press\ncover: brand\n",
    );
    fs.writeFileSync(
      path.join(pkg, "brand.md"),
      "---\nfor: everything\n---\n# Meridian Press\n\nMeridian Press is a small print journal built for quiet reading.\n",
    );
    fs.writeFileSync(
      path.join(pkg, "materials/tokens.json"),
      JSON.stringify({
        directions: {
          day: {
            label: "Day",
            palette: {
              background: "#f7f1e6",
              foreground: "#1b1410",
              accent: "#a23c1a",
            },
          },
          night: {
            label: "Night",
            palette: {
              background: "#0a0a0a",
              outerBackground: "#f7f1e6",
              foreground: "#f4f1ea",
              accent: "#c8f43a",
            },
          },
        },
        typography: {
          display: "Georgia, serif",
          body: "Helvetica Neue, sans-serif",
          scale: {
            "header-hero": { size: "44px", lineHeight: "1.1", weight: "600" },
            "header-secondary": {
              size: "24px",
              lineHeight: "1.25",
              weight: "500",
            },
          },
          weights: {
            regular: { value: 400, label: "Regular" },
            bold: { value: 700, label: "Bold" },
          },
        },
      }),
    );
    fs.writeFileSync(
      path.join(pkg, "materials/exemplars/email-day.html"),
      "<!doctype html><html><body><h1>Day Edition</h1></body></html>",
    );
    fs.writeFileSync(
      path.join(pkg, "materials/exemplars/email-night.html"),
      "<!doctype html><html><body><h1>Night Edition</h1></body></html>",
    );
    fs.writeFileSync(
      path.join(pkg, "materials/fonts/MeridianDisplay.woff2"),
      Buffer.from("wOF2"),
    );

    const { brandData, cssPath } = await compilePackage({
      packageDir: pkg,
      outDir,
    });
    const tokensCss = fs.readFileSync(cssPath, "utf8");

    expect(brandData.tokens.directions.map((d) => d.id)).toEqual([
      "day",
      "night",
    ]);
    const { day, night } = brandData.tokens.themeVars.byDirection;
    expect(day["--brand-bg"]).toBe("#f7f1e6");
    expect(night["--brand-bg"]).toBe("#0a0a0a");
    expect(night["--brand-surface"]).toBe("#f7f1e6");
    for (const ground of [
      night["--brand-surface"],
      night["--brand-surface-alt"],
    ]) {
      expect(
        contrastRatio(night["--brand-surface-ink"], ground),
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(night["--brand-surface-ink-muted"], ground),
      ).toBeGreaterThanOrEqual(4.5);
    }
    expect(tokensCss).toContain('[data-direction="day"]');
    expect(tokensCss).toContain('[data-direction="night"]');
    expect(brandData.assets.examples.html).toHaveLength(2);
    expect(brandData.assets.fonts).toHaveLength(1);
    expect(
      brandData.tokens.typeScale.map((r: { label: string }) => r.label),
    ).toEqual(["header-hero", "header-secondary"]);
    expect(
      brandData.tokens.typeWeights.map((w: { value: number }) => w.value),
    ).toEqual([400, 700]);
  });

  it("discovers and sanitizes SVG icons, pairs -filled variants, preserves stroke-width, and isolates logos", async () => {
    const root = makeTempDir("ghost-site-icons-");
    const pkg = path.join(root, "pkg");
    const outDir = path.join(root, "site");
    fs.mkdirSync(path.join(pkg, "materials/icons"), { recursive: true });
    fs.mkdirSync(path.join(pkg, "materials/logos"), { recursive: true });

    fs.writeFileSync(
      path.join(pkg, "manifest.yml"),
      "schema: ghost.package/v1\nid: atelier-icons\ncore:\n  - brand\n",
    );
    fs.writeFileSync(
      path.join(pkg, "brand.md"),
      "---\nfor: everything\n---\n# Atelier\n\nGeometric clarity.\n",
    );
    fs.writeFileSync(
      path.join(pkg, "materials/icons/star.svg"),
      '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#111111" stroke-width="1.75"><script>alert(1)</script><path d="M12 2l3 7h7l-5.5 4.5L18.5 21 12 16.5 5.5 21l2-7.5L2 9h7z" onclick="bad()"/></svg>',
    );
    fs.writeFileSync(
      path.join(pkg, "materials/icons/star-filled.svg"),
      '<svg viewBox="0 0 24 24" fill="#111111"><path d="M12 2l3 7h7l-5.5 4.5L18.5 21 12 16.5 5.5 21l2-7.5L2 9h7z"/></svg>',
    );
    fs.writeFileSync(
      path.join(pkg, "materials/icons/search.svg"),
      '<svg viewBox="0 0 24 24" fill="none" stroke="#222" stroke-width="1.5"><circle cx="11" cy="11" r="7"/></svg>',
    );
    fs.writeFileSync(
      path.join(pkg, "materials/logos/wordmark.svg"),
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 24"><text y="18">ATELIER</text></svg>',
    );

    const { brandData } = await compilePackage({ packageDir: pkg, outDir });

    expect(brandData.assets.icons.mode).toBe("svg");
    expect(brandData.assets.icons.items).toHaveLength(2);
    const star = brandData.assets.icons.items.find(
      (i: { id: string }) => i.id === "star",
    );
    expect(star).toBeTruthy();
    expect(star?.svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(star?.svg).toContain('stroke-width="1.75"');
    expect(star?.svg).not.toContain("<script");
    expect(star?.svg).not.toContain("onclick");
    expect(star?.svg).toContain("currentColor");
    expect(star?.filledSvg).toContain("currentColor");

    expect(brandData.assets.logos).toHaveLength(1);
    expect(brandData.assets.logos[0].filename).toBe("wordmark.svg");
    expect(brandData.assets.examples.total).toBe(0);
    // Package without declared type scale/weights produces empty arrays (never fabricated)
    expect(brandData.tokens.typeScale).toEqual([]);
    expect(brandData.tokens.typeWeights).toEqual([]);
  });

  it("preserves theme/ and site.config.yml across sync while refreshing generated/ and honoring source_url", async () => {
    const root = makeTempDir("ghost-site-sync-");
    const pkg = path.join(root, "pkg");
    const outDir = path.join(root, "site");
    fs.mkdirSync(pkg, { recursive: true });

    fs.writeFileSync(
      path.join(pkg, "manifest.yml"),
      "schema: ghost.package/v1\nid: sync-brand\ncore:\n  - core.brand\n",
    );
    fs.writeFileSync(
      path.join(pkg, "core.brand.md"),
      "---\nfor: everything\n---\n# Sync Brand\n\nOriginal tagline.\n",
    );
    fs.writeFileSync(
      path.join(pkg, "foundation.color.md"),
      "---\nfor: color\n---\nPrimary accent is `#1155cc`.\n",
    );

    await runInit({ packageDir: pkg, outDir });

    // Customize theme/ and site.config.yml
    const themeCssPath = path.join(outDir, "theme/theme.css");
    const sentinelCss = "\n/* CUSTOM DESIGN SENTINEL */\n";
    fs.appendFileSync(themeCssPath, sentinelCss);

    const cfgPath = path.join(outDir, "site.config.yml");
    fs.appendFileSync(
      cfgPath,
      '\ntitle: "Custom Brand Title"\nsource_url: "https://github.com/example/brand/blob/main/.ghost"\n',
    );

    // Update .ghost/ package
    fs.writeFileSync(
      path.join(pkg, "foundation.color.md"),
      "---\nfor: color\n---\nPrimary accent is `#d9480f`.\n",
    );

    await runSync({ outDir });

    expect(fs.readFileSync(themeCssPath, "utf8")).toContain(
      "/* CUSTOM DESIGN SENTINEL */",
    );
    const synced = JSON.parse(
      fs.readFileSync(path.join(outDir, "generated/brand-data.json"), "utf8"),
    );
    expect(synced.overview.title).toBe("Custom Brand Title");
    const swatches = synced.tokens.directions[0].groups.flatMap(
      (g: { swatches: Array<{ hex: string }> }) => g.swatches,
    );
    expect(
      swatches.some((s: { hex: string }) => s.hex.toLowerCase() === "#d9480f"),
    ).toBe(true);
    const colorNode = synced.chapters
      .flatMap(
        (g: { nodes: Array<{ id: string; sourceUrl: string }> }) => g.nodes,
      )
      .find((n: { id: string }) => n.id === "foundation.color");
    expect(colorNode?.sourceUrl).toBe(
      "https://github.com/example/brand/blob/main/.ghost/foundation.color.md",
    );
  });

  it("serves generated assets and theme files over HTTP while blocking path traversal", async () => {
    const outDir = makeTempDir("ghost-site-serve-");
    await runInit({ packageDir: DOCS_GHOST_PKG, outDir });

    const { server, port } = await startServer({ outDir, port: 0 });
    const baseUrl = `http://127.0.0.1:${port}`;
    try {
      const rootRes = await fetch(`${baseUrl}/`, { redirect: "manual" });
      expect(rootRes.status).toBe(302);
      expect(rootRes.headers.get("location")).toBe("/theme/");

      const htmlRes = await fetch(`${baseUrl}/theme/`);
      expect(htmlRes.status).toBe(200);
      expect(await htmlRes.text()).toContain("brand-tokens.css");

      const jsonRes = await fetch(`${baseUrl}/generated/brand-data.json`);
      expect(jsonRes.status).toBe(200);
      const data = await jsonRes.json();
      expect(data.schema).toBe("ghost-site.brand-data/v1");

      const traversalRes = await fetch(`${baseUrl}/..%2f..%2fetc/passwd`);
      expect([403, 404]).toContain(traversalRes.status);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("blocks symlinks that escape the allowed package root during compile, extraction, and serve", async () => {
    const rootDir = makeTempDir("ghost-site-symlink-");
    const secretDir = path.join(rootDir, "outside-secret");
    const pkgDir = path.join(rootDir, "pkg");
    const outDir = path.join(rootDir, "site");
    const directGenDir = path.join(rootDir, "direct-generated");

    fs.mkdirSync(secretDir, { recursive: true });
    fs.mkdirSync(path.join(pkgDir, "materials", "logos"), { recursive: true });
    fs.mkdirSync(path.join(pkgDir, "materials", "examples"), {
      recursive: true,
    });
    fs.mkdirSync(path.join(pkgDir, "materials", "asset-cache"), {
      recursive: true,
    });
    fs.mkdirSync(directGenDir, { recursive: true });

    // Files outside the package root that must never be read, tokenized, or copied.
    const secretLogo = path.join(secretDir, "secret-logo.svg");
    const secretHtml = path.join(secretDir, "secret-example.html");
    const secretCss = path.join(secretDir, "secret-tokens.css");
    const secretJson = path.join(secretDir, "secret-tokens.json");
    const secretFont = path.join(secretDir, "secret.woff2");
    const secretServe = path.join(secretDir, "secret-serve.txt");
    fs.writeFileSync(
      secretLogo,
      '<svg xmlns="http://www.w3.org/2000/svg"><text>SECRET_LOGO</text></svg>',
    );
    fs.writeFileSync(
      secretHtml,
      "<!doctype html><html><title>SECRET_HTML</title><body>SECRET_BODY</body></html>",
    );
    fs.writeFileSync(secretCss, ":root { --secret-color: #123456; }\n");
    fs.writeFileSync(
      secretJson,
      JSON.stringify({ palette: { secret: "#654321" } }),
    );
    fs.writeFileSync(secretFont, "SECRET_FONT_BYTES");
    fs.writeFileSync(secretServe, "TOP_SECRET_FILE_CONTENT");

    // Legitimate in-package file + symlink to it (should still work).
    const realLogo = path.join(pkgDir, "materials", "logos", "brand-mark.svg");
    fs.writeFileSync(
      realLogo,
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#111111"/></svg>',
    );
    fs.symlinkSync(
      realLogo,
      path.join(pkgDir, "materials", "logos", "brand-mark-alias.svg"),
    );

    // Escaping symlinks (file symlinks + directory symlink + CSS @font-face url + manifest entry).
    fs.symlinkSync(
      secretLogo,
      path.join(pkgDir, "materials", "logos", "escaped-logo.svg"),
    );
    fs.symlinkSync(
      secretHtml,
      path.join(pkgDir, "materials", "examples", "escaped-example.html"),
    );
    fs.symlinkSync(
      secretCss,
      path.join(pkgDir, "materials", "tokens-escaped.css"),
    );
    fs.symlinkSync(
      secretJson,
      path.join(pkgDir, "materials", "tokens-escaped.json"),
    );
    fs.symlinkSync(
      secretFont,
      path.join(pkgDir, "materials", "escaped-font.woff2"),
    );
    fs.symlinkSync(secretDir, path.join(pkgDir, "materials", "escaped-dir"));
    fs.writeFileSync(
      path.join(pkgDir, "materials", "tokens.css"),
      [
        "@font-face {",
        '  font-family: "LeakedFont";',
        '  src: url("./escaped-font.woff2") format("woff2");',
        "}",
        ":root { --safe-accent: #aa2200; }",
      ].join("\n"),
    );
    fs.writeFileSync(
      path.join(pkgDir, "materials", "asset-cache", "manifest.yml"),
      [
        "assets:",
        "  - title: Escaped Logo",
        "    kind: logo",
        "    file: ../logos/escaped-logo.svg",
      ].join("\n"),
    );

    fs.writeFileSync(
      path.join(pkgDir, "manifest.yml"),
      [
        "schema: ghost.package/v1",
        "id: symlink-brand",
        "core:",
        "  - brand",
      ].join("\n"),
    );
    fs.writeFileSync(
      path.join(pkgDir, "brand.md"),
      "---\nfor: brand\n---\n# Symlink Brand\nSafe color `#aa2200`.\n",
    );

    // 1. Direct token & asset extractors check realpath containment before reading or copying.
    const tokens = extractTokens({ packageDir: pkgDir, nodes: [] });
    const tokenSerialized = JSON.stringify(tokens);
    expect(tokenSerialized).not.toContain("#123456");
    expect(tokenSerialized).not.toContain("#654321");
    expect(tokenSerialized).toContain("#aa2200");
    // Escaping @font-face url was excluded.
    expect(tokens.cssFontFaces[0]?.urls).toEqual([]);

    const assets = extractAssets({
      packageDir: pkgDir,
      generatedDir: directGenDir,
      nodes: [],
      localFonts: [],
      cssFontFaces: tokens.cssFontFaces,
    });
    const assetSerialized = JSON.stringify(assets);
    expect(assetSerialized).not.toContain("SECRET_LOGO");
    expect(assetSerialized).not.toContain("SECRET_HTML");
    expect(
      fs.existsSync(path.join(directGenDir, "assets/logos/escaped-logo.svg")),
    ).toBe(false);
    expect(
      fs.existsSync(
        path.join(directGenDir, "assets/examples/escaped-example.html"),
      ),
    ).toBe(false);
    expect(
      fs.existsSync(
        path.join(directGenDir, "assets/escaped-dir/secret-logo.svg"),
      ),
    ).toBe(false);
    expect(
      fs.existsSync(path.join(directGenDir, "assets/escaped-font.woff2")),
    ).toBe(false);
    // In-package logo and in-package symlink remain copied.
    expect(
      fs.existsSync(path.join(directGenDir, "assets/logos/brand-mark.svg")),
    ).toBe(true);
    expect(
      fs.existsSync(
        path.join(directGenDir, "assets/logos/brand-mark-alias.svg"),
      ),
    ).toBe(true);

    // 2. Full compile rejects packages containing escaping symlinks via ghost's loader.
    await expect(runInit({ packageDir: pkgDir, outDir })).rejects.toThrow(
      /invalid symlinks/i,
    );

    // 2b. Legacy packages (without version/universal/core) also refuse escaping guidance symlinks.
    const legacyPkgDir = path.join(rootDir, "legacy-symlink-pkg");
    const legacyOutDir = makeTempDir("ghost-site-legacy-symlink-out-");
    fs.mkdirSync(legacyPkgDir, { recursive: true });
    fs.writeFileSync(
      path.join(legacyPkgDir, "manifest.yml"),
      "schema: ghost.package/v1\nid: legacy-symlink-brand\ncover: brand\n",
    );
    fs.writeFileSync(
      path.join(legacyPkgDir, "brand.md"),
      "---\nfor: brand\n---\n# Legacy Safe\n",
    );
    const outsideGuidance = path.join(secretDir, "outside-guidance.md");
    fs.writeFileSync(
      outsideGuidance,
      "---\nfor: secret\n---\n# Secret\nDO_NOT_PUBLISH_LEGACY_SECRET\n",
    );
    fs.symlinkSync(outsideGuidance, path.join(legacyPkgDir, "leaked.md"));
    await expect(
      runInit({ packageDir: legacyPkgDir, outDir: legacyOutDir }),
    ).rejects.toThrow(/resolves outside the package root/i);
    expect(
      fs.existsSync(path.join(legacyOutDir, "generated/brand-data.json")),
    ).toBe(false);

    // 3. After removing escaping symlinks, compile succeeds and startServer blocks escaping symlinks.
    fs.unlinkSync(path.join(pkgDir, "materials", "logos", "escaped-logo.svg"));
    fs.unlinkSync(
      path.join(pkgDir, "materials", "examples", "escaped-example.html"),
    );
    fs.unlinkSync(path.join(pkgDir, "materials", "tokens-escaped.css"));
    fs.unlinkSync(path.join(pkgDir, "materials", "tokens-escaped.json"));
    fs.unlinkSync(path.join(pkgDir, "materials", "escaped-font.woff2"));
    fs.unlinkSync(path.join(pkgDir, "materials", "escaped-dir"));

    await runInit({ packageDir: pkgDir, outDir });

    fs.symlinkSync(secretServe, path.join(outDir, "leaked.txt"));
    const { server, port } = await startServer({ outDir, port: 0 });
    try {
      const res = await fetch(`http://127.0.0.1:${port}/leaked.txt`);
      expect(res.status).toBe(403);
      expect(await res.text()).not.toContain("TOP_SECRET_FILE_CONTENT");
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("sanitizes HTML examples before copying and sandboxes preview iframes without allow-same-origin", async () => {
    const pkgDir = makeTempDir("ghost-site-html-sanitize-pkg-");
    const outDir = makeTempDir("ghost-site-html-sanitize-out-");
    fs.mkdirSync(path.join(pkgDir, "materials", "examples"), {
      recursive: true,
    });
    fs.writeFileSync(
      path.join(pkgDir, "manifest.yml"),
      [
        "schema: ghost.package/v1",
        "id: sanitize-brand",
        "core:",
        "  - brand",
      ].join("\n"),
    );
    fs.writeFileSync(
      path.join(pkgDir, "brand.md"),
      "---\nfor: brand\n---\n# Sanitize Brand\nAccent `#1b4965`.\n",
    );
    fs.writeFileSync(
      path.join(pkgDir, "materials", "examples", "card.html"),
      [
        "<!doctype html>",
        "<html>",
        "  <head>",
        "    <title>Brand Card Example</title>",
        '    <base href="https://evil.example/" />',
        '    <meta http-equiv="refresh" content="0;url=https://evil.example/" />',
        "    <style>.card { color: #1b4965; width: expression(alert(1)); background: url(javascript:alert(2)); }</style>",
        "    <script>alert('xss')</script>",
        "  </head>",
        '  <body onload="alert(3)">',
        '    <div class="card" onclick="steal()" style="color:#1b4965;behavior:url(x.htc)">Hello Brand</div>',
        '    <a href="jav&#x09;ascript:alert(4)">Bad link</a>',
        '    <img src="data:text/html,<script>alert(5)</script>" onerror="alert(6)" />',
        "    <svg/onload=alert(8)></svg>",
        '    <iframe src="https://evil.example/" srcdoc="<script>alert(7)</script>"></iframe>',
        '    <object data="https://evil.example/a.swf"></object>',
        "  </body>",
        "</html>",
      ].join("\n"),
    );

    const result = await runInit({ packageDir: pkgDir, outDir });
    const writtenPath = path.join(
      outDir,
      "generated/assets/examples/card.html",
    );
    expect(fs.existsSync(writtenPath)).toBe(true);
    const sanitized = fs.readFileSync(writtenPath, "utf8");

    // Executable/active content stripped
    expect(sanitized).not.toMatch(/<script\b/i);
    expect(sanitized).not.toMatch(/<iframe\b/i);
    expect(sanitized).not.toMatch(/<object\b/i);
    expect(sanitized).not.toMatch(/<base\b/i);
    expect(sanitized).not.toMatch(/http-equiv="refresh"/i);
    expect(sanitized).not.toMatch(/\bon(?:load|click|error)=/i);
    expect(sanitized).not.toMatch(/javascript:/i);
    expect(sanitized).not.toMatch(/data:text\/html/i);
    expect(sanitized).not.toMatch(/expression\s*\(/i);
    expect(sanitized).not.toMatch(/behavior\s*:/i);

    // Strict CSP meta tag injected and benign content preserved
    expect(sanitized).toContain('http-equiv="Content-Security-Policy"');
    expect(sanitized).toContain("script-src 'none'");
    expect(sanitized).toContain("Hello Brand");
    expect(sanitized).toContain("color: #1b4965");

    // Embedded preview iframes do not grant allow-same-origin
    const { document } = await renderStarterTheme(result.brandData);
    const iframes = document.querySelectorAll("iframe");
    expect(iframes.length).toBeGreaterThan(0);
    for (const iframe of iframes) {
      expect(iframe.getAttribute("sandbox")).toBe("");
    }

    // Local preview server also sends CSP header for HTML examples under generated/assets/
    const { server, port } = await startServer({ outDir, port: 0 });
    try {
      const res = await fetch(
        `http://127.0.0.1:${port}/generated/assets/examples/card.html`,
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("content-security-policy")).toContain(
        "script-src 'none'",
      );
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    } finally {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("limits CSS font copies to supported font formats and enforces HTML sanitization on all asset writes", async () => {
    const pkgDir = makeTempDir("ghost-site-font-policy-pkg-");
    const outDir = makeTempDir("ghost-site-font-policy-out-");
    fs.mkdirSync(path.join(pkgDir, "materials", "fonts"), { recursive: true });
    fs.mkdirSync(path.join(pkgDir, "materials", "logos"), { recursive: true });
    fs.writeFileSync(
      path.join(pkgDir, "manifest.yml"),
      [
        "schema: ghost.package/v1",
        "id: font-policy-brand",
        "core:",
        "  - brand",
      ].join("\n"),
    );
    fs.writeFileSync(
      path.join(pkgDir, "brand.md"),
      "---\nfor: brand\n---\n# Font Policy Brand\nPrimary `#223344`.\n",
    );
    // An HTML file outside materials/ referenced by CSS @font-face must never be copied as a font.
    const rootHtmlPath = path.join(pkgDir, "evil.html");
    fs.writeFileSync(
      rootHtmlPath,
      "<!doctype html><html><body><script>window.__pwn=1</script><p>Hi</p></body></html>",
    );
    // A non-font file inside materials/fonts/ referenced by CSS @font-face must also be ignored.
    const fakeFontJs = path.join(pkgDir, "materials", "fonts", "not-a-font.js");
    fs.writeFileSync(fakeFontJs, "alert(1);");
    // An HTML file inside materials/ (even if listed in a logo manifest) must always be sanitized.
    const materialsHtmlPath = path.join(
      pkgDir,
      "materials",
      "fonts",
      "payload.html",
    );
    fs.writeFileSync(
      materialsHtmlPath,
      "<!doctype html><html><body><script>window.__pwn=1</script><p>Safe</p></body></html>",
    );
    const validFontPath = path.join(
      pkgDir,
      "materials",
      "fonts",
      "brand.woff2",
    );
    fs.writeFileSync(validFontPath, Buffer.from("wOF2FAKEFONT"));
    fs.writeFileSync(
      path.join(pkgDir, "materials", "tokens.css"),
      [
        "@font-face {",
        '  font-family: "PolicyFont";',
        '  src: url("../evil.html") format("woff2"), url("./fonts/not-a-font.js") format("woff2"), url("./fonts/brand.woff2?v=1") format("woff2");',
        "}",
        ":root { --color-brand: #223344; }",
      ].join("\n"),
    );
    fs.writeFileSync(
      path.join(pkgDir, "materials", "logos", "manifest.yml"),
      [
        "schema: ghost.asset-cache/v1",
        "assets:",
        "  - path: ../fonts/payload.html",
        "    kind: logo",
        "    title: Sneaky HTML",
      ].join("\n"),
    );

    await runInit({ packageDir: pkgDir, outDir });
    expect(
      fs.existsSync(path.join(outDir, "generated/assets/fonts/brand.woff2")),
    ).toBe(true);
    expect(fs.existsSync(path.join(outDir, "generated/assets/evil.html"))).toBe(
      false,
    );
    expect(
      fs.existsSync(path.join(outDir, "generated/assets/fonts/not-a-font.js")),
    ).toBe(false);
    const tokensCss = fs.readFileSync(
      path.join(outDir, "generated/brand-tokens.css"),
      "utf8",
    );
    expect(tokensCss).toContain("./assets/fonts/brand.woff2");
    expect(tokensCss).not.toContain("./assets/evil.html");
    expect(tokensCss).not.toContain("./assets/fonts/not-a-font.js");

    // Any HTML written into generated/assets/ is sanitized with strict CSP.
    const copiedMaterialsHtml = path.join(
      outDir,
      "generated/assets/fonts/payload.html",
    );
    expect(fs.existsSync(copiedMaterialsHtml)).toBe(true);
    const htmlContent = fs.readFileSync(copiedMaterialsHtml, "utf8");
    expect(htmlContent).not.toMatch(/<script\b/i);
    expect(htmlContent).toContain("script-src 'none'");

    // Even if a forged cssFontFaces entry targets an HTML file directly, extractAssets refuses non-font extensions.
    const directGenDir = makeTempDir("ghost-site-font-policy-direct-");
    extractAssets({
      packageDir: pkgDir,
      generatedDir: directGenDir,
      nodes: [],
      localFonts: [],
      cssFontFaces: [
        {
          source: "materials/tokens.css",
          family: "Forged",
          rawBlock: '@font-face { src: url("../evil.html"); }',
          urls: [
            {
              rawUrl: "../evil.html",
              relFromPkg: "evil.html",
              resolvedAbs: rootHtmlPath,
              allowedRoot: pkgDir,
            },
          ],
        },
      ],
    });
    expect(fs.existsSync(path.join(directGenDir, "assets/evil.html"))).toBe(
      false,
    );
  });

  it("merges swatches from multiple CSS files into one default direction with first-wins precedence", async () => {
    const pkgDir = makeTempDir("ghost-site-css-merge-pkg-");
    const outDir = makeTempDir("ghost-site-css-merge-out-");
    fs.mkdirSync(path.join(pkgDir, "materials"), { recursive: true });
    fs.writeFileSync(
      path.join(pkgDir, "manifest.yml"),
      [
        "schema: ghost.package/v1",
        "id: css-merge-brand",
        "core:",
        "  - brand",
      ].join("\n"),
    );
    fs.writeFileSync(
      path.join(pkgDir, "brand.md"),
      "---\nfor: brand\n---\n# CSS Merge Brand\nMerged CSS tokens.\n",
    );
    fs.writeFileSync(
      path.join(pkgDir, "materials", "01-brand-tokens.css"),
      [
        ":root {",
        "  --brand-bg: #fafaf8;",
        "  --brand-primary: #112233;",
        "  --brand-shared: #aa0000;",
        '  --font-display: "Fraunces", Georgia, serif;',
        "}",
      ].join("\n"),
    );
    fs.writeFileSync(
      path.join(pkgDir, "materials", "02-extra-colors.css"),
      [
        ":root {",
        "  --brand-shared: #00bb00;",
        "  --brand-accent: #445566;",
        "  --brand-alias: var(--brand-primary);",
        '  --font-display: "Inter", sans-serif;',
        "}",
      ].join("\n"),
    );

    const result = await runInit({ packageDir: pkgDir, outDir });
    const directions = result.brandData.tokens.directions;
    expect(directions).toHaveLength(1);
    expect(directions[0].id).toBe("default");

    const swatches = directions[0].groups.flatMap(
      (g: { swatches: Array<{ token: string; hex: string; note: string }> }) =>
        g.swatches,
    );
    const byToken = new Map(swatches.map((s) => [s.token, s]));
    expect(byToken.get("--brand-primary")?.hex).toBe("#112233");
    expect(byToken.get("--brand-accent")?.hex).toBe("#445566");
    // Explicit first-wins precedence: 01-brand-tokens.css beats 02-extra-colors.css
    expect(byToken.get("--brand-shared")?.hex).toBe("#aa0000");
    expect(byToken.get("--brand-shared")?.note).toContain(
      "materials/01-brand-tokens.css",
    );
    // Cross-file var(--...) alias resolves to winning token
    expect(byToken.get("--brand-alias")?.hex).toBe("#112233");

    // Duplicate font custom property keeps earlier definition without duplicating entries
    const displayFonts = result.brandData.tokens.typography.filter(
      (t: { id: string }) => t.id === "font-display",
    );
    expect(displayFonts).toHaveLength(1);
    expect(displayFonts[0].primaryFamily).toBe("Fraunces");
  });

  it("stages generated output and preserves previous generated/ files if sync fails mid-build", async () => {
    const pkgDir = makeTempDir("ghost-site-atomic-pkg-");
    const outDir = makeTempDir("ghost-site-atomic-out-");
    fs.mkdirSync(path.join(pkgDir, "materials", "logos"), { recursive: true });
    fs.writeFileSync(
      path.join(pkgDir, "manifest.yml"),
      [
        "schema: ghost.package/v1",
        "id: atomic-brand",
        "core:",
        "  - brand",
      ].join("\n"),
    );
    fs.writeFileSync(
      path.join(pkgDir, "brand.md"),
      "---\nfor: brand\n---\n# Atomic Brand\nPrimary color `#123456`.\n",
    );
    fs.writeFileSync(
      path.join(pkgDir, "materials", "logos", "mark.svg"),
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#123456"/></svg>',
    );
    fs.writeFileSync(
      path.join(pkgDir, "materials", "logos", "mark.png"),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );

    await runInit({ packageDir: pkgDir, outDir });

    const dataPath = path.join(outDir, "generated/brand-data.json");
    const cssPath = path.join(outDir, "generated/brand-tokens.css");
    const logoPath = path.join(outDir, "generated/assets/logos/mark.svg");
    const prevData = fs.readFileSync(dataPath, "utf8");
    const prevCss = fs.readFileSync(cssPath, "utf8");
    const prevLogo = fs.readFileSync(logoPath, "utf8");

    // Simulate an asset read/copy failure during a subsequent sync
    const copySpy = vi.spyOn(fs, "copyFileSync").mockImplementationOnce(() => {
      throw new Error("Simulated asset copy failure");
    });
    try {
      await expect(runSync({ outDir })).rejects.toThrow(
        "Simulated asset copy failure",
      );
    } finally {
      copySpy.mockRestore();
    }

    // Previous generated output remains completely intact and no staging dirs remain
    expect(fs.readFileSync(dataPath, "utf8")).toBe(prevData);
    expect(fs.readFileSync(cssPath, "utf8")).toBe(prevCss);
    expect(fs.readFileSync(logoPath, "utf8")).toBe(prevLogo);
    const outEntries = fs.readdirSync(outDir);
    expect(outEntries.some((e) => e.startsWith(".generated-staging-"))).toBe(
      false,
    );
    expect(outEntries.some((e) => e.startsWith("generated.backup-"))).toBe(
      false,
    );
  });

  it("produces byte-identical generated output across repeated syncs with the same inputs", async () => {
    const outDir = makeTempDir("ghost-site-deterministic-");
    await runInit({ packageDir: DOCS_GHOST_PKG, outDir });

    const snapshotDir = (dir: string, root = dir): Map<string, Buffer> => {
      const entries = new Map<string, Buffer>();
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          for (const [k, v] of snapshotDir(full, root)) {
            entries.set(k, v);
          }
        } else {
          const rel = path.relative(root, full).split(path.sep).join("/");
          entries.set(rel, fs.readFileSync(full));
        }
      }
      return entries;
    };

    const generatedDir = path.join(outDir, "generated");
    await runSync({ outDir });
    const firstRun = snapshotDir(generatedDir);
    const firstJson = JSON.parse(
      firstRun.get("brand-data.json")?.toString("utf8") || "{}",
    );
    expect("generatedAt" in firstJson).toBe(false);

    // Wait briefly so any wall-clock timestamp would differ
    await new Promise((resolve) => setTimeout(resolve, 25));

    await runSync({ outDir });
    const secondRun = snapshotDir(generatedDir);

    expect([...secondRun.keys()].sort()).toEqual([...firstRun.keys()].sort());
    for (const [relPath, firstBytes] of firstRun.entries()) {
      const secondBytes = secondRun.get(relPath);
      expect(secondBytes).toBeDefined();
      expect(secondBytes && Buffer.compare(firstBytes, secondBytes)).toBe(0);
    }
  });

  it("rejects init on an existing output directory when --package or --universal mismatches site.config.yml", async () => {
    const root = makeTempDir("ghost-site-init-mismatch-");
    const pkgA = path.join(root, "pkg-a");
    const pkgB = path.join(root, "pkg-b");
    const uniDir = path.join(root, "universal");
    const outDir = path.join(root, "site");

    fs.mkdirSync(pkgA, { recursive: true });
    fs.mkdirSync(pkgB, { recursive: true });
    fs.mkdirSync(uniDir, { recursive: true });

    fs.writeFileSync(
      path.join(pkgA, "manifest.yml"),
      "schema: ghost.package/v1\nid: brand-a\ncore:\n  - brand\n",
    );
    fs.writeFileSync(
      path.join(pkgA, "brand.md"),
      "---\nfor: brand a\n---\n# Brand A\nPrimary `#111111`.\n",
    );
    fs.writeFileSync(
      path.join(pkgB, "manifest.yml"),
      "schema: ghost.package/v1\nid: brand-b\ncore:\n  - brand\n",
    );
    fs.writeFileSync(
      path.join(pkgB, "brand.md"),
      "---\nfor: brand b\n---\n# Brand B\nPrimary `#222222`.\n",
    );

    await runInit({ packageDir: pkgA, outDir });

    // Customize theme/ so we can verify rejected init with --force-theme writes nothing
    const themeCssPath = path.join(outDir, "theme/theme.css");
    fs.appendFileSync(themeCssPath, "\n/* KEEP ME */\n");
    const prevData = fs.readFileSync(
      path.join(outDir, "generated/brand-data.json"),
      "utf8",
    );

    await expect(
      runInit({ packageDir: pkgB, outDir, forceTheme: true }),
    ).rejects.toThrow(/site\.config\.yml.*source\.package/i);

    await expect(
      runInit({ packageDir: pkgA, outDir, universalDir: uniDir }),
    ).rejects.toThrow(/site\.config\.yml.*source\.universal/i);

    // Nothing was overwritten by the rejected init calls
    expect(fs.readFileSync(themeCssPath, "utf8")).toContain("/* KEEP ME */");
    expect(
      fs.readFileSync(path.join(outDir, "generated/brand-data.json"), "utf8"),
    ).toBe(prevData);

    // Re-running init with the matching package succeeds cleanly
    const repeat = await runInit({ packageDir: pkgA, outDir });
    expect(repeat.brandData.packageMeta.id).toBe("brand-a");
  });

  it("parses full YAML site.config.yml including multiline intros with blank lines/headings and unindented lists", async () => {
    const pkgDir = makeTempDir("ghost-site-yaml-pkg-");
    const outDir = makeTempDir("ghost-site-yaml-out-");
    fs.mkdirSync(pkgDir, { recursive: true });
    fs.writeFileSync(
      path.join(pkgDir, "manifest.yml"),
      ["schema: ghost.package/v1", "id: yaml-brand", "core:", "  - brand"].join(
        "\n",
      ),
    );
    fs.writeFileSync(
      path.join(pkgDir, "brand.md"),
      "---\nfor: brand\n---\n# YAML Brand\n",
    );
    fs.writeFileSync(
      path.join(pkgDir, "foundation.voice.md"),
      "---\nfor: writing copy\n---\n# Voice\nStay clear.\n",
    );
    fs.writeFileSync(
      path.join(pkgDir, "context.email.md"),
      "---\nfor: writing email\n---\n# Email\nStay brief.\n",
    );

    await runInit({ packageDir: pkgDir, outDir });
    const relPkg = path.relative(outDir, pkgDir).split(path.sep).join("/");
    fs.writeFileSync(
      path.join(outDir, "site.config.yml"),
      [
        "source:",
        `  package: ${JSON.stringify(relPkg)}`,
        "chapterOrder:",
        "- context",
        "- foundation",
        "intros:",
        "  overview: |-",
        "    # Welcome",
        "",
        "    First paragraph.",
        "",
        "    Second paragraph.",
      ].join("\n"),
    );

    const synced = await runSync({ outDir });
    expect(synced.brandData.chapters.map((c) => c.kind)).toEqual([
      "context",
      "foundation",
    ]);
    expect(synced.brandData.overview.humanIntro).toBe(
      "# Welcome\n\nFirst paragraph.\n\nSecond paragraph.",
    );
  });

  it("renders indented markdown headings without stalling and parses links with parentheses and inline code labels", async () => {
    const pkgDir = makeTempDir("ghost-site-md-parser-pkg-");
    const outDir = makeTempDir("ghost-site-md-parser-out-");
    fs.mkdirSync(pkgDir, { recursive: true });
    fs.writeFileSync(
      path.join(pkgDir, "manifest.yml"),
      [
        "schema: ghost.package/v1",
        "id: md-parser-brand",
        "core:",
        "  - brand",
      ].join("\n"),
    );
    fs.writeFileSync(
      path.join(pkgDir, "brand.md"),
      "---\nfor: brand\n---\n# MD Parser Brand\n",
    );
    fs.writeFileSync(
      path.join(pkgDir, "foundation.links.md"),
      [
        "---",
        "for: markdown rendering edge cases",
        "---",
        "# Links & Headings",
        "",
        "## Details",
        "",
        "  ### Indented Heading",
        "",
        "Read [Typography](https://en.wikipedia.org/wiki/Typography_(design)) and [Run `ghost gather`](https://example.com/cli_(v1)).",
        "",
        "Ignore unsafe [Bad `cmd`](javascript:alert(1)) links.",
      ].join("\n"),
    );

    const result = await runInit({ packageDir: pkgDir, outDir });
    const { document } = await renderStarterTheme(result.brandData);
    const article = document.getElementById("node-foundation-links");
    expect(article).not.toBeNull();
    const h3s = article
      ?.querySelectorAll("h3")
      .map((node) => (node as unknown as { innerHTML?: string }).innerHTML);
    const paragraphs = article
      ?.querySelectorAll("p")
      .map((node) => (node as unknown as { innerHTML?: string }).innerHTML)
      .filter(Boolean)
      .join("\n");

    expect(h3s).toContain("Indented Heading");
    expect(paragraphs).toContain(
      '<a href="https://en.wikipedia.org/wiki/Typography_(design)" target="_blank" rel="noopener noreferrer">Typography</a>',
    );
    expect(paragraphs).toContain(
      '<a href="https://example.com/cli_(v1)" target="_blank" rel="noopener noreferrer">Run <code>ghost gather</code></a>',
    );
    expect(paragraphs).toContain("Bad <code>cmd</code>");
    expect(paragraphs).not.toContain("javascript:");
  });

  it("strips credentials from git remotes and source_url overrides before writing brand-data.json", async () => {
    expect(
      normalizeGitRemoteToWebBase(
        "https://user:example-secret-cred@github.com/acme/brand.git",
      ),
    ).toBe("https://github.com/acme/brand");
    expect(
      normalizeGitRemoteToWebBase(
        "ssh://user:example-secret-cred@github.com/acme/brand.git",
      ),
    ).toBe("https://github.com/acme/brand");
    expect(normalizeGitRemoteToWebBase("git@github.com:acme/brand.git")).toBe(
      "https://github.com/acme/brand",
    );

    const repoDir = makeTempDir("ghost-site-cred-remote-repo-");
    const pkgDir = path.join(repoDir, ".ghost");
    const outDir = makeTempDir("ghost-site-cred-remote-out-");
    fs.mkdirSync(pkgDir, { recursive: true });
    fs.writeFileSync(
      path.join(pkgDir, "manifest.yml"),
      "schema: ghost.package/v1\nid: cred-brand\ncore:\n  - brand\n",
    );
    fs.writeFileSync(
      path.join(pkgDir, "brand.md"),
      "---\nfor: brand\n---\n# Cred Brand\n",
    );
    fs.writeFileSync(
      path.join(pkgDir, "foundation.color.md"),
      "---\nfor: color\n---\n# Color\n",
    );

    const cleanGitEnv = Object.fromEntries(
      Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")),
    );
    execFileSync("git", ["init", "-b", "main"], {
      cwd: repoDir,
      env: cleanGitEnv,
    });
    execFileSync(
      "git",
      [
        "remote",
        "add",
        "origin",
        "https://bot-user:example-secret-cred@github.com/acme/brand.git",
      ],
      { cwd: repoDir, env: cleanGitEnv },
    );

    await runInit({ packageDir: pkgDir, outDir });
    const generatedJson = fs.readFileSync(
      path.join(outDir, "generated/brand-data.json"),
      "utf8",
    );
    expect(generatedJson).not.toContain("bot-user");
    expect(generatedJson).not.toContain("example-secret-cred");
    expect(generatedJson).toContain(
      "https://github.com/acme/brand/blob/main/.ghost/foundation.color.md",
    );

    // Override with embedded credentials strips userinfo; javascript: override is rejected
    const configPath = path.join(outDir, "site.config.yml");
    const baseCfg = fs.readFileSync(configPath, "utf8");
    fs.writeFileSync(
      configPath,
      `${baseCfg}\nsource_url: "https://bot:example-secret-cred@github.com/acme/custom/blob/main/.ghost"\n`,
    );
    await runSync({ outDir });
    const afterOverride = fs.readFileSync(
      path.join(outDir, "generated/brand-data.json"),
      "utf8",
    );
    expect(afterOverride).not.toContain("example-secret-cred");
    expect(afterOverride).toContain(
      "https://github.com/acme/custom/blob/main/.ghost/foundation.color.md",
    );

    fs.writeFileSync(
      configPath,
      `${baseCfg}\nsource_url: "javascript:alert(1)"\n`,
    );
    const unsafeSync = await runSync({ outDir });
    const colorNode = unsafeSync.brandData.chapters
      .flatMap(
        (c: { nodes: Array<{ id: string; sourceUrl: string | null }> }) =>
          c.nodes,
      )
      .find((n: { id: string }) => n.id === "foundation.color");
    expect(colorNode?.sourceUrl).toBeNull();
  });

  it("parses HTML examples with parse5 so quoted '>' attributes and fake <head> tags cannot bypass sanitization or CSP placement", () => {
    const bypassPayload =
      '<!doctype html><html><body><textarea><head></textarea><img title=">" onerror="window.__xss=1" src=x><template><script>window.__tpl=1</script><img title=">" onerror="window.__tpl2=1"></template><svg><style>body{display:none}</style><script>window.__svg=1</script><path d="M0 0h10v10z"/></svg></body></html>';
    const sanitized = sanitizeHtmlExample(bypassPayload);

    expect(sanitized).not.toMatch(/onerror/i);
    expect(sanitized).not.toMatch(/<script/i);
    expect(sanitized).not.toMatch(/window\.__xss/i);
    expect(sanitized).not.toMatch(/window\.__tpl/i);
    expect(sanitized).not.toMatch(/window\.__svg/i);
    // Embedded <svg> <style> is stripped
    expect(sanitized).not.toContain("display:none");
    // Real <head> gets the CSP meta tag first, before <body>
    expect(sanitized).toMatch(
      /<head><meta http-equiv="Content-Security-Policy" content="[^"]*script-src 'none'[^"]*">/i,
    );
    expect(sanitized.indexOf("Content-Security-Policy")).toBeLessThan(
      sanitized.indexOf("<body>"),
    );
  });

  it("keeps safe stylesheets in copied SVGs, strips them from inline SVGs, and serves SVG files with CSP", async () => {
    const pkgDir = makeTempDir("ghost-site-svg-sanitize-pkg-");
    const outDir = makeTempDir("ghost-site-svg-sanitize-out-");
    fs.mkdirSync(path.join(pkgDir, "materials/logos"), { recursive: true });
    fs.mkdirSync(path.join(pkgDir, "materials/icons"), { recursive: true });

    fs.writeFileSync(
      path.join(pkgDir, "manifest.yml"),
      "schema: ghost.package/v1\nid: svg-sanitize-brand\ncore:\n  - brand\n",
    );
    fs.writeFileSync(
      path.join(pkgDir, "brand.md"),
      "---\nfor: brand\n---\n# SVG Sanitize Brand\n",
    );
    fs.writeFileSync(
      path.join(pkgDir, "materials/logos/mark.svg"),
      [
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" onload="window.__svg=1">',
        '  <style>@import "https://example.com/asset.css"; .mark { fill: #1769aa; stroke: url(#paint); position: fixed; } .external { fill: url("https://example.com/paint.svg#x"); }</style>',
        "  <script>window.__svgScript = 1;</script>",
        '  <a href="javascript:alert(1)"><rect width="24" height="24"/></a>',
        '  <path class="mark" title=">" onclick="alert(2)" style="fill: #1b4965; position: fixed; inset: 0; z-index: 9999; stroke-width: 2" d="M2 2h20v20H2z"/>',
        "</svg>",
      ].join("\n"),
    );
    fs.writeFileSync(
      path.join(pkgDir, "materials/icons/star.svg"),
      [
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">',
        "  <style><![CDATA[.star { stroke-width: 2; display: none; }]]></style>",
        '  <path class="star" style="fill: none; stroke: #111111; position: fixed; z-index: 9999" d="M12 2l3 7h7l-5.5 4.5L18 21l-6-4-6 4 1.5-7.5L2 9h7z"/>',
        "</svg>",
      ].join("\n"),
    );

    const directSvg = sanitizeSvgDocument(
      '<svg xmlns="http://www.w3.org/2000/svg"><style>body{display:none}</style><script>alert(1)</script><use href="https://evil.test/x.svg#a"/><use href="#local-grad"/><path d="M0 0h10" style="fill:#123456;position:fixed;background:url(https://evil.test/p)"/></svg>',
    );
    expect(directSvg).not.toBeNull();
    expect(directSvg).not.toContain("<style");
    expect(directSvg).not.toContain("<script");
    expect(directSvg).not.toContain("evil.test");
    expect(directSvg).not.toContain("position");
    expect(directSvg).toContain('href="#local-grad"');
    expect(directSvg).toContain("fill: #123456");

    const result = await runInit({ packageDir: pkgDir, outDir });

    const copiedLogo = fs.readFileSync(
      path.join(outDir, "generated/assets/logos/mark.svg"),
      "utf8",
    );
    expect(copiedLogo).toContain(
      "<style>.mark{fill:#1769aa;stroke:url(#paint)}</style>",
    );
    expect(copiedLogo).not.toMatch(/<script|onload|onclick|javascript:/i);
    expect(copiedLogo).not.toMatch(/@import|example\.com|\.external/i);
    expect(copiedLogo).not.toContain("position");
    expect(copiedLogo).not.toContain("z-index");
    expect(copiedLogo).toContain("fill: #1b4965");
    expect(copiedLogo).toContain('d="M2 2h20v20H2z"');

    const copiedIcon = fs.readFileSync(
      path.join(outDir, "generated/assets/icons/star.svg"),
      "utf8",
    );
    expect(copiedIcon).toContain("<style>.star{stroke-width:2}</style>");
    expect(copiedIcon).not.toMatch(/display|position|z-index/i);

    const inlineIcon = result.brandData.assets.icons.items[0]?.svg || "";
    expect(inlineIcon).not.toMatch(/<style|position|z-index/i);
    expect(inlineIcon).toContain("d=");

    const { server, port } = await startServer({ outDir, port: 0 });
    try {
      const res = await fetch(
        `http://127.0.0.1:${port}/generated/assets/logos/mark.svg`,
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("content-security-policy")).toContain(
        "script-src 'none'",
      );
    } finally {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
