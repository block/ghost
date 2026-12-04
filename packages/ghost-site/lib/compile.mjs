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
import { discoverLocalFonts, extractAssets } from "./extract-assets.mjs";
import { extractTokens, humanizeKey } from "./extract-tokens.mjs";
import { parseFrontmatter, parseYaml } from "./yaml.mjs";

const RESERVED_ROOT_FILES = new Set([
  "glossary.md",
  "readme.md",
  "agents.md",
  "claude.md",
]);
const AVOID_KINDS = new Set(["anti-goal", "cliche"]);
const STANDARD_KINDS = new Set(["standard", "shared"]);

const DONT_HEADING_RE =
  /^(misuse|never|don't|dont|avoid|anti-patterns?|prohibitions?|what to avoid)$/i;
const DO_HEADING_RE = /^(rules|do|non-negotiables|requirements|always)$/i;
const AGENT_HEADING_RE =
  /^(skeleton|open|open questions?|check|checks|route|authoring|self-check)$/i;
const FALLBACK_HEADING_RE =
  /^(if no guidance applies|when guidance is missing|fallback)$/i;

function readManifest(packageDir) {
  const ymlPath = path.join(packageDir, "manifest.yml");
  const yamlPath = path.join(packageDir, "manifest.yaml");
  const manifestPath = fs.existsSync(ymlPath)
    ? ymlPath
    : fs.existsSync(yamlPath)
      ? yamlPath
      : null;
  if (!manifestPath) {
    throw new Error(
      `No manifest.yml found in Ghost package directory: ${packageDir}`,
    );
  }
  const parsed = parseYaml(fs.readFileSync(manifestPath, "utf8"));
  const schema = parsed.schema || "unknown";
  if (
    schema !== "ghost.package/v1" &&
    schema !== "ghost.fingerprint-package/v1"
  ) {
    throw new Error(
      `Unsupported manifest schema "${schema}" in ${manifestPath}`,
    );
  }
  const core = Array.isArray(parsed.core) ? parsed.core.map(String) : [];
  const cover = parsed.cover ? String(parsed.cover) : null;
  return {
    schema,
    id: String(parsed.id || path.basename(packageDir)),
    version: parsed.version ? String(parsed.version) : null,
    universal: parsed.universal ? String(parsed.universal) : null,
    cover,
    core,
    mode:
      core.length > 0 || parsed.universal || parsed.version
        ? "cascade"
        : "legacy-cover",
  };
}

function readGlossary(packageDir) {
  const glossaryPath = path.join(packageDir, "glossary.md");
  if (!fs.existsSync(glossaryPath)) {
    return { kindOrder: [], descriptions: {} };
  }
  const { data, body } = parseFrontmatter(
    fs.readFileSync(glossaryPath, "utf8"),
  );
  const kindOrder = [];
  if (Array.isArray(data.kinds)) {
    for (const k of data.kinds) {
      if (typeof k === "string") kindOrder.push(k);
      else if (k && typeof k === "object" && k.name)
        kindOrder.push(String(k.name));
    }
  }

  // Parse `# <kind>` sections in glossary body for kind descriptions
  const descriptions = {};
  const chunks = body.split(/^# /m);
  for (const chunk of chunks.slice(1)) {
    const nl = chunk.indexOf("\n");
    const heading = (nl === -1 ? chunk : chunk.slice(0, nl)).trim();
    const rest = (nl === -1 ? "" : chunk.slice(nl + 1))
      .split(/\n---\n/)[0]
      .trim();
    if (heading && rest) {
      const firstPara = rest
        .split(/\n\s*\n/)[0]
        .replace(/\s+/g, " ")
        .trim();
      descriptions[heading.toLowerCase()] = firstPara;
    }
  }

  return { kindOrder, descriptions };
}

function extractBullets(markdownText) {
  const lines = String(markdownText ?? "").split("\n");
  const bullets = [];
  let current = null;

  for (const rawLine of lines) {
    const m = rawLine.match(/^\s*[-*]\s+(.*)$/);
    if (m) {
      if (current !== null) bullets.push(current.trim());
      current = m[1];
    } else if (current !== null && /^\s{2,}\S/.test(rawLine)) {
      current += ` ${rawLine.trim()}`;
    } else if (rawLine.trim() === "") {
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

  let title = null;
  let startIdx = 0;
  if (lines[0]?.startsWith("# ")) {
    title = lines[0].slice(2).trim();
    startIdx = 1;
  }

  const rawSections = [];
  let current = { heading: null, lines: [] };

  for (let i = startIdx; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith("## ")) {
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

function normalizeMaterials(rawMaterials) {
  if (!Array.isArray(rawMaterials)) return [];
  const out = [];
  for (const item of rawMaterials) {
    if (typeof item === "string" && item.trim()) {
      out.push({ locator: item.trim(), note: "" });
    } else if (item && typeof item === "object" && item.locator) {
      out.push({
        locator: String(item.locator).trim(),
        note: String(item.note || "").trim(),
      });
    }
  }
  return out;
}

function deriveNodeTitle(id, slug, parsedTitle) {
  if (parsedTitle) return parsedTitle;
  return humanizeKey(slug || id);
}

function resolveGitSourceBase(packageDir, overrideUrl = null) {
  if (overrideUrl && typeof overrideUrl === "string" && overrideUrl.trim()) {
    return overrideUrl.trim().replace(/\/+$/, "");
  }
  try {
    const gitOpts = {
      cwd: packageDir,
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

    let webBase = null;
    // Match ssh://...@host/owner/repo(.git), git@host:owner/repo(.git), https://host/owner/repo(.git)
    const sshUrl = remoteRaw.match(
      /^ssh:\/\/(?:[^@]+@)?([^/]+)\/(.+?)(?:\.git)?$/i,
    );
    const scpUrl = remoteRaw.match(/^[^@]+@([^:]+):(.+?)(?:\.git)?$/i);
    const httpUrl = remoteRaw.match(/^https?:\/\/([^/]+)\/(.+?)(?:\.git)?$/i);
    const matched = sshUrl || scpUrl || httpUrl;
    if (matched) {
      webBase = `https://${matched[1]}/${matched[2]}`;
    }
    if (!webBase) return null;

    const relPkg = path
      .relative(topLevel, path.resolve(packageDir))
      .split(path.sep)
      .join("/");
    return relPkg && !relPkg.startsWith("..")
      ? `${webBase}/blob/${branch}/${relPkg}`
      : `${webBase}/blob/${branch}`;
  } catch {
    return null;
  }
}

function readPackageNodes(
  packageDir,
  sourceLabel = "brand",
  sourceBaseUrl = null,
) {
  const nodes = [];
  const entries = fs.readdirSync(packageDir, { withFileTypes: true });
  for (const entry of entries) {
    // Strictly skip directories (checks/, materials/, hidden dirs) and non-markdown files
    if (!entry.isFile()) continue;
    if (!entry.name.endsWith(".md")) continue;
    if (RESERVED_ROOT_FILES.has(entry.name.toLowerCase())) continue;

    const absPath = path.join(packageDir, entry.name);
    const raw = fs.readFileSync(absPath, "utf8");
    const { data: fm, body } = parseFrontmatter(raw);
    const id = entry.name.slice(0, -3);
    const dotIdx = id.indexOf(".");
    const kind = dotIdx > 0 ? id.slice(0, dotIdx) : null;
    const slug = dotIdx > 0 ? id.slice(dotIdx + 1) : id;
    const sections = splitNodeSections(body);
    const forText = String(fm.for ?? fm.description ?? fm.context ?? "").trim();
    const requires = Array.isArray(fm.requires) ? fm.requires.map(String) : [];
    const materials = normalizeMaterials(fm.materials);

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

    const sourceFile = entry.name;
    const sourceUrl = sourceBaseUrl
      ? `${sourceBaseUrl}/${encodeURIComponent(sourceFile)}`
      : null;

    nodes.push({
      id,
      kind,
      slug,
      title: deriveNodeTitle(id, slug, sections.title),
      source: sourceLabel,
      sourceFile,
      sourceUrl,
      rawMarkdown: raw,
      for: forText,
      requires,
      materials,
      body: body.trim(),
      sections,
      contrasts,
    });
  }
  return nodes.sort((a, b) => a.id.localeCompare(b.id));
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

function cleanGeneratedDir(generatedDir) {
  fs.rmSync(generatedDir, { recursive: true, force: true });
  fs.mkdirSync(generatedDir, { recursive: true });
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

export function compilePackage({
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

  const manifest = readManifest(resolvedPkg);
  const glossary = readGlossary(resolvedPkg);
  const siteConfig = siteConfigOverride ?? readSiteConfig(resolvedOut);
  const hiddenKinds = new Set(
    (siteConfig.hiddenKinds || []).map((k) => String(k).toLowerCase()),
  );

  // Read brand nodes (checks/ is strictly ignored)
  const brandSourceBase = resolveGitSourceBase(
    resolvedPkg,
    siteConfig.source_url || siteConfig.sourceUrl,
  );
  const brandNodes = readPackageNodes(resolvedPkg, "brand", brandSourceBase);

  // Optional paired --universal package
  let universalManifest = null;
  let universalNodes = [];
  if (resolvedUniversal) {
    if (!fs.existsSync(resolvedUniversal)) {
      throw new Error(
        `Universal Ghost package directory not found: ${resolvedUniversal}`,
      );
    }
    universalManifest = readManifest(resolvedUniversal);
    const universalSourceBase = resolveGitSourceBase(resolvedUniversal);
    universalNodes = readPackageNodes(
      resolvedUniversal,
      "universal",
      universalSourceBase,
    );
  }

  const allNodes = [...brandNodes, ...universalNodes];

  // Clean & recreate generated/ (NEVER touches theme/ or site.config.yml)
  const generatedDir = path.join(resolvedOut, "generated");
  cleanGeneratedDir(generatedDir);

  // Discover local fonts before token extraction so prose fallback knows bundled faces
  const localFonts = discoverLocalFonts(resolvedPkg, brandNodes);

  // Extract tokens (CSS -> JSON -> prose fallback + WCAG + semantic theme vars)
  const tokens = extractTokens({
    packageDir: resolvedPkg,
    nodes: brandNodes,
    localFonts,
  });

  // Extract & copy local assets (fonts, logos, image examples, HTML examples)
  const assets = extractAssets({
    packageDir: resolvedPkg,
    generatedDir,
    nodes: brandNodes,
    localFonts,
    cssFontFaces: tokens.cssFontFaces,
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
      if (!chapterNodesByKind.has(kindKey)) chapterNodesByKind.set(kindKey, []);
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
    generatedAt: new Date().toISOString(),
    packageMeta: {
      id: manifest.id,
      schema: manifest.schema,
      mode: manifest.mode,
      version: manifest.version,
      universalConstraint: manifest.universal,
      universalPackageId: universalManifest?.id || null,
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

  // Write generated/brand-data.json
  const dataPath = path.join(generatedDir, "brand-data.json");
  fs.writeFileSync(dataPath, `${JSON.stringify(brandData, null, 2)}\n`, "utf8");

  // Write generated/brand-tokens.css
  const cssText = buildTokensCss({ tokens, assets, manifest });
  const cssPath = path.join(generatedDir, "brand-tokens.css");
  fs.writeFileSync(cssPath, cssText, "utf8");

  return {
    dataPath,
    cssPath,
    generatedDir,
    brandData,
  };
}
