/**
 * Deterministic Ghost package -> brand guideline site compiler.
 * Supports:
 *   - `ghost.package/v1` (legacy `cover:` OR paired cascade `core:` / `universal:` / `version:` + `--universal <dir>`)
 *   - `ghost.fingerprint-package/v1` (legacy `cover:`)
 *   - `for:` (canonical 0.36.0) + `description:` / `context:` (legacy)
 *   - `requires:` prerequisite links & backlinks
 *   - Glossary-driven kind ordering & descriptions
 *   - Human-first filtering: excludes `checks/`, collapses `Skeleton`/`Open`/`Check` into `agentSpecs`,
 *     extracts `Misuse`/`Never` into structured Do/Don't arrays, routes `anti-goal.*`/`cliche.*` to
 *     `avoid`, routes `standard.*`/`shared.*`/`--universal` to `standards`.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  normalizeMaterial,
  parseGlossary,
} from "../../ghost/dist/ghost-core/index.js";
import { maskFencedCode } from "../../ghost/dist/ghost-core/markdown.js";
import {
  loadGhostPackage,
  resolveGhostPackage,
} from "../../ghost/dist/package.js";
import { discoverLocalFonts, extractAssets } from "./extract-assets.mjs";
import { extractTokens, humanizeKey } from "./extract-tokens.mjs";
import {
  discoverBundledMaterials,
  resolveContainedRealFile,
  resolveContainedRealPath,
} from "./fs-safe.mjs";
import { parseYaml } from "./yaml.mjs";

const AVOID_KINDS = new Set(["anti-goal", "cliche"]);
const STANDARD_KINDS = new Set(["standard", "shared"]);

const DONT_HEADING_RE =
  /^(misuse|never|don't|dont|avoid|anti-patterns?|prohibitions?|what to avoid)$/i;
const DO_HEADING_RE = /^(rules|do|non-negotiables|requirements|always)$/i;
const AGENT_HEADING_RE =
  /^(skeleton|open|open questions?|check|checks|route|authoring|self-check)$/i;
const FALLBACK_HEADING_RE =
  /^(if no guidance applies|when guidance is missing|fallback)$/i;

function readGlossary(packageDir) {
  const glossaryPath = path.join(packageDir, "glossary.md");
  let lstat;
  try {
    lstat = fs.lstatSync(glossaryPath);
  } catch {
    return { kindOrder: [], descriptions: {} };
  }
  const realGlossary = resolveContainedRealFile(glossaryPath, packageDir);
  if (!realGlossary) {
    if (lstat.isSymbolicLink() || lstat.isFile()) {
      throw new Error(
        `Refusing to read glossary.md resolving outside package root: ${packageDir}`,
      );
    }
    return { kindOrder: [], descriptions: {} };
  }
  const parsed = parseGlossary(fs.readFileSync(realGlossary, "utf8"));
  if (!parsed.glossary) {
    throw new Error(
      `Invalid glossary.md in ${packageDir}: ${parsed.errors.join("; ")}`,
    );
  }
  const kindOrder = [];
  const descriptions = {};
  for (const kind of parsed.glossary.kinds) {
    kindOrder.push(kind.name);
    const trimmed = String(kind.purpose || "")
      .split(/\n---\n/)[0]
      .trim();
    if (trimmed) {
      const firstPara = trimmed
        .split(/\n\s*\n/)[0]
        .replace(/\s+/g, " ")
        .trim();
      descriptions[kind.name.toLowerCase()] = firstPara;
    }
  }
  return { kindOrder, descriptions };
}

function extractBullets(markdownText) {
  const normalized = String(markdownText ?? "").replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const maskedLines = maskFencedCode(normalized).split("\n");
  const bullets = [];
  let current = null;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const maskedLine = maskedLines[i] ?? "";
    const m = maskedLine.match(/^\s*[-*]\s+(.*)$/);
    if (m) {
      if (current !== null) bullets.push(current.trim());
      current = rawLine.replace(/^\s*[-*]\s+/, "");
    } else if (current !== null && /^\s{2,}\S/.test(maskedLine)) {
      current += ` ${rawLine.trim()}`;
    } else if (maskedLine.trim() === "") {
      if (current !== null) {
        bullets.push(current.trim());
        current = null;
      }
    }
  }
  if (current !== null) bullets.push(current.trim());
  return bullets.filter(Boolean);
}

function parseNotInsteadPair(text) {
  const clean = String(text ?? "").trim();
  // Matches: "Not X; instead Y" or "Not X — instead Y"
  const notInstead = clean.match(
    /^Not\s+([\s\S]+?)(?:;\s*|\s+[—-]\s+)instead\s+([\s\S]+)$/i,
  );
  if (notInstead) {
    return {
      avoid: notInstead[1].replace(/[.;,\s]+$/, "").trim(),
      replace: notInstead[2].trim(),
    };
  }
  // Matches Ghost antimedian format: "Reject X → Y" or "Reject X -> Y"
  const rejectArrow = clean.match(
    /^Reject\s+([\s\S]+?)\s*(?:→|->)\s*([\s\S]+)$/i,
  );
  if (rejectArrow) {
    return {
      avoid: rejectArrow[1].replace(/[.;,\s]+$/, "").trim(),
      replace: rejectArrow[2].trim(),
    };
  }
  return null;
}

function splitNodeSections(body) {
  const normalized = String(body ?? "")
    .replace(/\r\n/g, "\n")
    .trim();
  const lines = normalized.split("\n");
  const maskedLines = maskFencedCode(normalized).split("\n");

  let title = null;
  let startIdx = 0;
  if (maskedLines[0]?.startsWith("# ")) {
    title = lines[0].slice(2).trim();
    startIdx = 1;
  }

  const rawSections = [];
  let current = { heading: null, lines: [] };

  for (let i = startIdx; i < lines.length; i++) {
    const line = lines[i];
    const maskedLine = maskedLines[i] ?? "";
    if (maskedLine.startsWith("## ")) {
      if (
        current.heading !== null ||
        current.lines.join("\n").trim().length > 0
      ) {
        rawSections.push({
          heading: current.heading,
          body: current.lines.join("\n").trim(),
        });
      }
      current = { heading: line.slice(3).trim(), lines: [] };
    } else {
      current.lines.push(line);
    }
  }
  if (current.heading !== null || current.lines.join("\n").trim().length > 0) {
    rawSections.push({
      heading: current.heading,
      body: current.lines.join("\n").trim(),
    });
  }

  const main = [];
  const dontSections = [];
  const agentSpecs = [];
  const fallback = [];
  const donts = [];
  const dos = [];

  for (const sec of rawSections) {
    const h = sec.heading || "";
    if (h && AGENT_HEADING_RE.test(h)) {
      agentSpecs.push(sec);
    } else if (h && FALLBACK_HEADING_RE.test(h)) {
      fallback.push(sec);
    } else if (h && DONT_HEADING_RE.test(h)) {
      dontSections.push(sec);
      for (const b of extractBullets(sec.body)) {
        donts.push({ text: b, pair: parseNotInsteadPair(b) });
      }
    } else {
      main.push(sec);
      if (h && DO_HEADING_RE.test(h)) {
        for (const b of extractBullets(sec.body)) {
          dos.push(b);
        }
      }
    }
  }

  return { title, main, dontSections, donts, dos, agentSpecs, fallback };
}

function deriveNodeTitle(id, slug, parsedTitle) {
  if (parsedTitle) return parsedTitle;
  return humanizeKey(slug || id);
}

function getCleanGitEnv() {
  const cleanEnv = { ...process.env };
  delete cleanEnv.GIT_DIR;
  delete cleanEnv.GIT_WORK_TREE;
  delete cleanEnv.GIT_INDEX_FILE;
  return cleanEnv;
}

function resolveAllowedRepoRoot(packageDir) {
  const resolvedPkg = path.resolve(packageDir);
  try {
    const topLevel = execFileSync("git", ["rev-parse", "--show-toplevel"], {
      cwd: resolvedPkg,
      env: getCleanGitEnv(),
      encoding: "utf8",
      timeout: 1500,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (topLevel && resolveContainedRealPath(resolvedPkg, topLevel)) {
      return fs.realpathSync(topLevel);
    }
  } catch {
    // Not inside a git repository; restrict local material resolution to the package root.
  }
  return fs.realpathSync(resolvedPkg);
}

function sanitizeSourceOverrideUrl(overrideUrl) {
  if (!overrideUrl || typeof overrideUrl !== "string") return null;
  const trimmed = overrideUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    parsed.username = "";
    parsed.password = "";
    parsed.hash = "";
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return null;
  }
}

export function normalizeGitRemoteToWebBase(remoteRaw) {
  const trimmed = String(remoteRaw || "").trim();
  if (!trimmed) return null;

  // HTTP(S) or ssh:// remotes: parse via URL and use .host only so embedded credentials are never included.
  if (/^(?:https?|ssh):\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (!parsed.host) return null;
      const cleanPath = parsed.pathname
        .replace(/^\/+/, "")
        .replace(/\/+$/, "")
        .replace(/\.git$/i, "");
      if (!cleanPath) return null;
      return `https://${parsed.host}/${cleanPath}`;
    } catch {
      return null;
    }
  }

  // SCP-style SSH remotes: git@host:owner/repo(.git)
  const scpUrl = trimmed.match(/^[^@\s]+@([^:/\s]+):(.+?)(?:\.git)?$/i);
  if (scpUrl) {
    const cleanPath = scpUrl[2].replace(/^\/+/, "").replace(/\/+$/, "");
    return cleanPath ? `https://${scpUrl[1]}/${cleanPath}` : null;
  }

  return null;
}

function resolveGitSourceBase(packageDir, overrideUrl = null) {
  if (overrideUrl && typeof overrideUrl === "string" && overrideUrl.trim()) {
    return sanitizeSourceOverrideUrl(overrideUrl);
  }
  try {
    const gitOpts = {
      cwd: packageDir,
      env: getCleanGitEnv(),
      encoding: "utf8",
      timeout: 1500,
      stdio: ["ignore", "pipe", "ignore"],
    };
    const topLevel = execFileSync(
      "git",
      ["rev-parse", "--show-toplevel"],
      gitOpts,
    ).trim();
    const remoteRaw = execFileSync(
      "git",
      ["remote", "get-url", "origin"],
      gitOpts,
    ).trim();
    let branch = "main";
    try {
      const head = execFileSync(
        "git",
        ["rev-parse", "--abbrev-ref", "HEAD"],
        gitOpts,
      ).trim();
      if (head && head !== "HEAD") branch = head;
    } catch {
      // fallback to main
    }

    const webBase = normalizeGitRemoteToWebBase(remoteRaw);
    if (!webBase) return null;

    const realTopLevel = fs.realpathSync(topLevel);
    const realPackageDir = fs.realpathSync(packageDir);
    const relPkg = path
      .relative(realTopLevel, realPackageDir)
      .split(path.sep)
      .join("/");
    return relPkg && !relPkg.startsWith("..")
      ? `${webBase}/blob/${branch}/${relPkg}`
      : `${webBase}/blob/${branch}`;
  } catch {
    return null;
  }
}

function buildLoadedNodes(
  loaded,
  packageDir,
  universalDir,
  brandSourceBase,
  universalSourceBase,
) {
  const universalIdSet = new Set(loaded.cascade?.universalNodeIds ?? []);
  const brandNodes = [];
  const universalNodes = [];

  for (const catalogNode of loaded.catalog.nodes.values()) {
    const isUniversal = universalIdSet.has(catalogNode.id);
    const sourceDir = isUniversal && universalDir ? universalDir : packageDir;
    const sourceBaseUrl = isUniversal ? universalSourceBase : brandSourceBase;
    const sourceFile = `${catalogNode.id}.md`;
    const absPath = path.join(sourceDir, sourceFile);
    const raw = fs.existsSync(absPath) ? fs.readFileSync(absPath, "utf8") : "";
    const kind = catalogNode.kind ?? null;
    const slug = catalogNode.slug;
    const sections = splitNodeSections(catalogNode.body);
    const forText = String(catalogNode.for ?? "").trim();
    const requires = Array.isArray(catalogNode.requires)
      ? catalogNode.requires.map(String)
      : [];
    const materials = Array.isArray(catalogNode.materials)
      ? catalogNode.materials.map((item) => {
          const normalized = normalizeMaterial(item);
          return {
            locator: normalized.locator,
            note: normalized.note ?? "",
          };
        })
      : [];

    // Extract Not-X-instead-Y and Reject-X-→-Y pairs for anti-goal / cliche nodes
    const contrasts = [];
    if (kind && AVOID_KINDS.has(kind)) {
      for (const sec of sections.main) {
        const bullets = extractBullets(sec.body);
        for (const b of bullets) {
          const pair = parseNotInsteadPair(b);
          if (pair)
            contrasts.push({
              section: sec.heading || "",
              label: null,
              ...pair,
              raw: b,
            });
        }
        // Also support paragraph-level pairs under `### Heading` (e.g. cliche.median / anti-goal.median)
        if (bullets.length === 0) {
          let activeSubheading = null;
          for (const para of sec.body.split(/\n\s*\n/)) {
            const subMatch = para.match(/^###\s+(.+?)(?:\n([\s\S]*))?$/);
            let candidate = para;
            if (subMatch) {
              activeSubheading = subMatch[1].trim();
              candidate = (subMatch[2] || "").trim();
            }
            const clean = candidate.replace(/\s+/g, " ").trim();
            if (!clean) continue;
            const pair = parseNotInsteadPair(clean);
            if (pair) {
              contrasts.push({
                section: sec.heading || "",
                label: activeSubheading,
                ...pair,
                raw: clean,
              });
            }
          }
        }
      }
    }

    const encodedFile = sourceFile
      .split("/")
      .map((seg) => encodeURIComponent(seg))
      .join("/");
    const sourceUrl = sourceBaseUrl ? `${sourceBaseUrl}/${encodedFile}` : null;

    const compiledNode = {
      id: catalogNode.id,
      kind,
      slug,
      title: deriveNodeTitle(catalogNode.id, slug, sections.title),
      source: isUniversal ? "universal" : "brand",
      sourceFile,
      sourceUrl,
      rawMarkdown: raw,
      for: forText,
      requires,
      materials,
      body: catalogNode.body.trim(),
      sections,
      contrasts,
    };

    if (isUniversal) {
      universalNodes.push(compiledNode);
    } else {
      brandNodes.push(compiledNode);
    }
  }

  brandNodes.sort((a, b) => a.id.localeCompare(b.id));
  universalNodes.sort((a, b) => a.id.localeCompare(b.id));
  return { brandNodes, universalNodes };
}

function readSiteConfig(outDir) {
  const ymlPath = path.join(outDir, "site.config.yml");
  const yamlPath = path.join(outDir, "site.config.yaml");
  const configPath = fs.existsSync(ymlPath)
    ? ymlPath
    : fs.existsSync(yamlPath)
      ? yamlPath
      : null;
  if (!configPath) return {};
  try {
    return parseYaml(fs.readFileSync(configPath, "utf8")) ?? {};
  } catch {
    return {};
  }
}

function deriveBrandTitle(manifest, coverNodes, siteConfig) {
  if (siteConfig.title) return String(siteConfig.title);
  // Look for a human-readable H1 in the cover node (ignoring generic "Brand")
  for (const n of coverNodes) {
    if (n.sections.title && !/^brand$/i.test(n.sections.title)) {
      return n.sections.title;
    }
  }
  return humanizeKey(manifest.id);
}

function deriveTagline(coverNodes, siteConfig) {
  if (siteConfig.subtitle) return String(siteConfig.subtitle);
  for (const n of coverNodes) {
    const firstPara = (n.sections.main[0]?.body || "")
      .split(/\n\s*\n/)[0]
      ?.replace(/\*\*/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (firstPara) {
      // First sentence if reasonably sized
      const sent = firstPara.match(/^[^.!?]+[.!?]/);
      return sent && sent[0].length <= 220 ? sent[0] : firstPara.slice(0, 220);
    }
  }
  return "Brand Guidelines";
}

function swapDirectoryAtomically(stagingDir, targetDir) {
  const backupDir = fs.existsSync(targetDir)
    ? `${targetDir}.backup-${process.pid}-${Date.now()}`
    : null;
  if (backupDir) {
    fs.renameSync(targetDir, backupDir);
  }
  try {
    fs.renameSync(stagingDir, targetDir);
  } catch (err) {
    if (backupDir && fs.existsSync(backupDir) && !fs.existsSync(targetDir)) {
      try {
        fs.renameSync(backupDir, targetDir);
      } catch {
        // Best-effort restore of previous generated directory
      }
    }
    throw err;
  }
  if (backupDir) {
    fs.rmSync(backupDir, { recursive: true, force: true });
  }
}

function buildTokensCss({ tokens, assets, manifest }) {
  const lines = [
    `/* Generated by ghost-site sync for "${manifest.id}" — do not hand-edit. */`,
    `/* Re-run \`ghost-site sync\` after updating .ghost/ to refresh these tokens. */`,
    "",
  ];

  // 1. @font-face declarations
  if (assets.fontFaceCss.length > 0) {
    lines.push("/* Bundled & token-declared fonts */");
    lines.push(...assets.fontFaceCss);
    lines.push("");
  }

  // 2. Default direction semantic tokens + raw swatches
  const defaultVars = tokens.themeVars.default;
  lines.push(":root {");
  for (const [k, v] of Object.entries(defaultVars)) {
    lines.push(`  ${k}: ${v};`);
  }

  // Emit raw direction-0 color tokens so custom themes can reference exact swatches
  const seenVar = new Set(Object.keys(defaultVars));
  const defaultDir = tokens.directions[0];
  if (defaultDir) {
    lines.push("");
    lines.push("  /* Extracted palette swatches */");
    for (const group of defaultDir.groups) {
      for (const sw of group.swatches) {
        if (!sw.token || seenVar.has(sw.token)) continue;
        seenVar.add(sw.token);
        lines.push(`  ${sw.token}: ${sw.hex};`);
      }
    }
  }
  lines.push("}");
  lines.push("");

  // 3. Multi-direction overrides (e.g., `[data-direction="night"]`)
  if (tokens.directions.length > 1) {
    for (const dir of tokens.directions) {
      const dirVars = tokens.themeVars.byDirection[dir.id];
      if (!dirVars) continue;
      lines.push(`[data-direction="${dir.id}"] {`);
      for (const [k, v] of Object.entries(dirVars)) {
        lines.push(`  ${k}: ${v};`);
      }
      const dirSeen = new Set(Object.keys(dirVars));
      for (const group of dir.groups) {
        for (const sw of group.swatches) {
          if (!sw.token || dirSeen.has(sw.token)) continue;
          dirSeen.add(sw.token);
          lines.push(`  ${sw.token}: ${sw.hex};`);
        }
      }
      lines.push("}");
      lines.push("");
    }
  }

  return lines.join("\n");
}

function serializeNode(
  node,
  assetsCopiedMap,
  targetIndex,
  backlinksMap,
  introsConfig,
) {
  const linkedMaterials = node.materials.map((m) => {
    const clean = m.locator.replace(/^\.\//, "");
    const assetPath = assetsCopiedMap[clean] || null;
    return {
      locator: m.locator,
      note: m.note,
      assetPath,
      isExternal: /^[a-z]+:/i.test(m.locator),
    };
  });

  const requiresLinks = node.requires.map((reqId) => {
    const info = targetIndex.get(reqId);
    return info
      ? { id: reqId, title: info.title, section: info.section, kind: info.kind }
      : { id: reqId, title: humanizeKey(reqId), section: null, kind: null };
  });

  const requiredBy = (backlinksMap.get(node.id) || []).map((srcId) => {
    const info = targetIndex.get(srcId);
    return info
      ? { id: srcId, title: info.title, section: info.section, kind: info.kind }
      : { id: srcId, title: humanizeKey(srcId), section: null, kind: null };
  });

  return {
    id: node.id,
    kind: node.kind,
    slug: node.slug,
    title: node.title,
    source: node.source,
    sourceFile: node.sourceFile || `${node.id}.md`,
    sourceUrl: node.sourceUrl || null,
    rawMarkdown: node.rawMarkdown || "",
    for: node.for,
    humanIntro: introsConfig?.[node.id] || null,
    requires: requiresLinks,
    requiredBy,
    materials: linkedMaterials,
    sections: {
      main: node.sections.main,
      donts: node.sections.donts,
      dos: node.sections.dos,
      agentSpecs: node.sections.agentSpecs,
      fallback: node.sections.fallback,
    },
    contrasts: node.contrasts,
  };
}

export async function compilePackage({
  packageDir,
  outDir,
  universalDir = null,
  siteConfigOverride = null,
}) {
  const resolvedPkg = path.resolve(packageDir);
  const resolvedOut = path.resolve(outDir);
  const resolvedUniversal = universalDir ? path.resolve(universalDir) : null;

  if (!fs.existsSync(resolvedPkg)) {
    throw new Error(`Ghost package directory not found: ${resolvedPkg}`);
  }
  if (resolvedUniversal && !fs.existsSync(resolvedUniversal)) {
    throw new Error(
      `Universal Ghost package directory not found: ${resolvedUniversal}`,
    );
  }

  const primaryPaths = resolveGhostPackage(resolvedPkg);
  const universalPaths = resolvedUniversal
    ? resolveGhostPackage(resolvedUniversal)
    : undefined;
  const loaded = await loadGhostPackage(primaryPaths, universalPaths);
  if (loaded.invalid.length > 0) {
    const details = loaded.invalid
      .map((item) => `${item.file}: ${item.message}`)
      .join("; ");
    throw new Error(`Invalid ghost package node(s): ${details}`);
  }

  const manifest = {
    schema: loaded.manifest.schema,
    id: loaded.manifest.id,
    version: loaded.manifest.version ?? null,
    universal: loaded.manifest.universal ?? null,
    cover: loaded.manifest.cover ?? null,
    core: loaded.manifest.core ? [...loaded.manifest.core] : [],
    mode: loaded.cascade ? "cascade" : "legacy-cover",
  };
  const universalPackageId = loaded.cascade?.provenance?.universal?.id ?? null;

  const glossary = readGlossary(resolvedPkg);
  const siteConfig = siteConfigOverride ?? readSiteConfig(resolvedOut);
  const hiddenKinds = new Set(
    (siteConfig.hiddenKinds || []).map((k) => String(k).toLowerCase()),
  );

  const brandSourceBase = resolveGitSourceBase(
    resolvedPkg,
    siteConfig.source_url || siteConfig.sourceUrl,
  );
  const universalSourceBase = resolvedUniversal
    ? resolveGitSourceBase(resolvedUniversal)
    : null;
  const { brandNodes, universalNodes } = buildLoadedNodes(
    loaded,
    resolvedPkg,
    resolvedUniversal,
    brandSourceBase,
    universalSourceBase,
  );

  const allNodes = [...brandNodes, ...universalNodes];

  // Stage all generated output into a sibling temp directory and swap into
  // generated/ only after every read, extraction, and write succeeds.
  // (NEVER touches theme/ or site.config.yml.)
  fs.mkdirSync(resolvedOut, { recursive: true });
  const generatedDir = path.join(resolvedOut, "generated");
  const stagingDir = fs.mkdtempSync(
    path.join(resolvedOut, ".generated-staging-"),
  );

  try {
    // Walk bundled materials once per sync and share across font, token, and asset extractors
    const bundledMaterials = discoverBundledMaterials(resolvedPkg);

    // Discover local fonts before token extraction so prose fallback knows bundled faces
    const localFonts = discoverLocalFonts(
      resolvedPkg,
      brandNodes,
      bundledMaterials,
    );
    const allowedRepoRoot = resolveAllowedRepoRoot(resolvedPkg);

    // Extract tokens (CSS -> JSON -> prose fallback + WCAG + semantic theme vars)
    const tokens = extractTokens({
      packageDir: resolvedPkg,
      repoRoot: allowedRepoRoot,
      nodes: brandNodes,
      localFonts,
      bundledMaterials,
    });

    // Extract & copy local assets (fonts, logos, image examples, HTML examples)
    const assets = extractAssets({
      packageDir: resolvedPkg,
      generatedDir: stagingDir,
      nodes: brandNodes,
      localFonts,
      cssFontFaces: tokens.cssFontFaces,
      bundledMaterials,
    });

    // Identify cover / core automatic root nodes
    const rootIds = new Set();
    if (manifest.cover) rootIds.add(manifest.cover);
    for (const c of manifest.core) rootIds.add(c);
    if (rootIds.size === 0) {
      // Fallback: if brand.md or index.md exists without manifest declaration
      const fallbackRoot = brandNodes.find(
        (n) => n.id === "brand" || n.id === "index",
      );
      if (fallbackRoot) rootIds.add(fallbackRoot.id);
    }

    const coverNodes = brandNodes.filter((n) => rootIds.has(n.id));
    const nonCoverBrandNodes = brandNodes.filter((n) => !rootIds.has(n.id));

    // Route nodes into chapters, avoid, and standards
    const avoidNodes = [];
    const standardNodes = [];
    const chapterNodesByKind = new Map();

    for (const node of nonCoverBrandNodes) {
      const kindKey = (node.kind || "general").toLowerCase();
      if (hiddenKinds.has(kindKey)) continue;

      if (AVOID_KINDS.has(kindKey)) {
        avoidNodes.push(node);
      } else if (STANDARD_KINDS.has(kindKey)) {
        standardNodes.push(node);
      } else {
        if (!chapterNodesByKind.has(kindKey))
          chapterNodesByKind.set(kindKey, []);
        chapterNodesByKind.get(kindKey).push(node);
      }
    }

    // Paired --universal nodes always go to standards (unless already covered in brand)
    const brandNodeIds = new Set(brandNodes.map((n) => n.id));
    for (const uNode of universalNodes) {
      if (!brandNodeIds.has(uNode.id)) {
        standardNodes.push(uNode);
      }
    }

    // Build target index & backlinks for `requires:` cross-links
    const targetIndex = new Map();
    for (const n of coverNodes)
      targetIndex.set(n.id, {
        title: n.title,
        section: "overview",
        kind: n.kind,
      });
    for (const list of chapterNodesByKind.values()) {
      for (const n of list)
        targetIndex.set(n.id, {
          title: n.title,
          section: "chapters",
          kind: n.kind,
        });
    }
    for (const n of avoidNodes)
      targetIndex.set(n.id, { title: n.title, section: "avoid", kind: n.kind });
    for (const n of standardNodes)
      targetIndex.set(n.id, {
        title: n.title,
        section: "standards",
        kind: n.kind,
      });

    const backlinksMap = new Map();
    for (const n of allNodes) {
      for (const reqId of n.requires) {
        if (!backlinksMap.has(reqId)) backlinksMap.set(reqId, []);
        backlinksMap.get(reqId).push(n.id);
      }
    }

    // Determine chapter group ordering: siteConfig.chapterOrder -> glossary.kindOrder -> alphabetical
    const preferredOrder = [
      ...(Array.isArray(siteConfig.chapterOrder)
        ? siteConfig.chapterOrder.map((k) => String(k).toLowerCase())
        : []),
      ...glossary.kindOrder.map((k) => k.toLowerCase()),
    ];
    const orderedKinds = [...chapterNodesByKind.keys()].sort((a, b) => {
      const idxA = preferredOrder.indexOf(a);
      const idxB = preferredOrder.indexOf(b);
      if (idxA !== -1 && idxB !== -1) return idxA - idxB;
      if (idxA !== -1) return -1;
      if (idxB !== -1) return 1;
      return a.localeCompare(b);
    });

    const introsConfig = siteConfig.intros || {};
    const serialize = (n) =>
      serializeNode(
        n,
        assets.copiedFiles,
        targetIndex,
        backlinksMap,
        introsConfig,
      );

    const chapterGroups = orderedKinds.map((kindKey) => ({
      kind: kindKey,
      label: humanizeKey(kindKey),
      description: glossary.descriptions[kindKey] || "",
      humanIntro: introsConfig[`kind:${kindKey}`] || null,
      nodes: chapterNodesByKind.get(kindKey).map(serialize),
    }));

    const serializedCover = coverNodes.map(serialize);
    const fallbackNotes = serializedCover.flatMap((n) => n.sections.fallback);

    const brandData = {
      schema: "ghost-site.brand-data/v1",
      packageMeta: {
        id: manifest.id,
        schema: manifest.schema,
        mode: manifest.mode,
        version: manifest.version,
        universalConstraint: manifest.universal,
        universalPackageId,
        cover: manifest.cover,
        core: manifest.core,
        nodeCount: brandNodes.length,
        universalNodeCount: universalNodes.length,
        glossaryKinds: glossary.kindOrder,
      },
      overview: {
        title: deriveBrandTitle(manifest, coverNodes, siteConfig),
        tagline: deriveTagline(coverNodes, siteConfig),
        humanIntro: introsConfig.overview || null,
        nodes: serializedCover,
        fallbackNotes,
      },
      tokens: {
        sources: tokens.sources,
        directions: tokens.directions,
        excludedColors: tokens.excludedColors,
        typography: tokens.typography,
        typeScale: tokens.typeScale,
        typeWeights: tokens.typeWeights,
        controls: tokens.controls,
        googleFonts: tokens.googleFonts,
        themeVars: tokens.themeVars,
      },
      assets: {
        fonts: assets.fonts,
        logos: assets.logos,
        icons: assets.icons,
        examples: assets.examples,
      },
      chapters: chapterGroups,
      avoid: {
        label: "What to Avoid",
        description:
          glossary.descriptions["anti-goal"] ||
          glossary.descriptions.cliche ||
          "Rejected defaults, neighboring styles, and off-brand patterns to escape.",
        humanIntro: introsConfig.avoid || null,
        nodes: avoidNodes.map(serialize),
      },
      standards: {
        label: "Standards",
        description:
          glossary.descriptions.standard ||
          glossary.descriptions.shared ||
          "Cross-brand obligations and defaults that apply alongside brand-specific rules.",
        humanIntro: introsConfig.standards || null,
        nodes: standardNodes.map(serialize),
      },
      config: {
        title: siteConfig.title || null,
        subtitle: siteConfig.subtitle || null,
        hiddenKinds: [...hiddenKinds],
      },
    };

    // Write staged generated/brand-data.json
    const stagedDataPath = path.join(stagingDir, "brand-data.json");
    fs.writeFileSync(
      stagedDataPath,
      `${JSON.stringify(brandData, null, 2)}\n`,
      "utf8",
    );

    // Write staged generated/brand-tokens.css
    const cssText = buildTokensCss({ tokens, assets, manifest });
    const stagedCssPath = path.join(stagingDir, "brand-tokens.css");
    fs.writeFileSync(stagedCssPath, cssText, "utf8");

    // Promote staged build into generated/ only after all reads and writes succeed
    swapDirectoryAtomically(stagingDir, generatedDir);

    return {
      dataPath: path.join(generatedDir, "brand-data.json"),
      cssPath: path.join(generatedDir, "brand-tokens.css"),
      generatedDir,
      brandData,
    };
  } catch (err) {
    if (fs.existsSync(stagingDir)) {
      fs.rmSync(stagingDir, { recursive: true, force: true });
    }
    throw err;
  }
}
