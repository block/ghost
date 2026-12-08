/**
 * Generic brand token extractor for Ghost packages.
 * Waterfall:
 *   1. CSS token files (`materials/*tokens*.css`, `@font-face` + `:root` custom properties)
 *   2. Schema-free JSON token walker (flat palettes, multi-direction `directions.<mode>.palette`,
 *      W3C `{ $value }`, excluded/retired hex arrays, typography, control radii)
 *   3. Prose `#RRGGBB` & typography fallback for packages without a machine-readable token file
 *   4. Deterministic WCAG 2.1 contrast calculation & safe semantic `--brand-*` theme vars
 */

import fs from "node:fs";
import path from "node:path";
import {
  classifyMaterialLocator,
  resolveLocalMaterialLocator,
} from "../../ghost/dist/ghost-core/index.js";
import {
  resolveContainedRealFile,
  resolveContainedRealPath,
} from "./fs-safe.mjs";

const KNOWN_GOOGLE_FONTS = new Set([
  "Libre Baskerville",
  "Nunito",
  "Poppins",
  "Inter",
  "DM Sans",
  "DM Mono",
  "DM Serif Display",
  "Playfair Display",
  "Merriweather",
  "Work Sans",
  "Space Grotesk",
  "Space Mono",
  "IBM Plex Sans",
  "IBM Plex Mono",
  "IBM Plex Serif",
  "Lora",
  "Fraunces",
  "Plus Jakarta Sans",
  "Source Serif 4",
  "Source Sans 3",
  "JetBrains Mono",
  "Archivo",
  "Manrope",
  "Outfit",
  "Bitter",
  "Newsreader",
  "Instrument Serif",
  "Instrument Sans",
  "Crimson Pro",
  "Cormorant Garamond",
]);

export function normalizeHex(input) {
  if (typeof input !== "string") return null;
  const trimmed = input.trim();
  const m6 = trimmed.match(/^#([0-9a-fA-F]{6})$/);
  if (m6) return `#${m6[1].toLowerCase()}`;
  const m3 = trimmed.match(/^#([0-9a-fA-F]{3})$/);
  if (m3) {
    const [r, g, b] = m3[1].toLowerCase().split("");
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return null;
}

export function hexToRgb(hex) {
  const norm = normalizeHex(hex);
  if (!norm) return null;
  return {
    r: parseInt(norm.slice(1, 3), 16),
    g: parseInt(norm.slice(3, 5), 16),
    b: parseInt(norm.slice(5, 7), 16),
  };
}

export function relativeLuminance(hex) {
  const rgb = hexToRgb(hex);
  if (!rgb) return 0;
  const channel = (v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return (
    0.2126 * channel(rgb.r) + 0.7152 * channel(rgb.g) + 0.0722 * channel(rgb.b)
  );
}

export function contrastRatio(hexA, hexB) {
  const lumA = relativeLuminance(hexA);
  const lumB = relativeLuminance(hexB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return Math.round(((lighter + 0.05) / (darker + 0.05)) * 100) / 100;
}

export function wcagGrade(ratio) {
  if (ratio >= 7) return "AAA";
  if (ratio >= 4.5) return "AA";
  if (ratio >= 3) return "AA Large";
  return "Fail";
}

export function bestTextColor(
  bgHex,
  darkCandidate = "#111111",
  lightCandidate = "#ffffff",
) {
  const darkRatio = contrastRatio(bgHex, darkCandidate);
  const lightRatio = contrastRatio(bgHex, lightCandidate);
  return darkRatio >= lightRatio ? darkCandidate : lightCandidate;
}

export function colorSaturation(hex) {
  const rgb = hexToRgb(hex);
  if (!rgb) return 0;
  const r = rgb.r / 255;
  const g = rgb.g / 255;
  const b = rgb.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return 0;
  const l = (max + min) / 2;
  return l > 0.5 ? (max - min) / (2 - max - min) : (max - min) / (max + min);
}

function shiftHex(hex, amount) {
  const rgb = hexToRgb(hex);
  if (!rgb) return hex;
  const clamp = (n) => Math.max(0, Math.min(255, Math.round(n)));
  const r = clamp(rgb.r + amount);
  const g = clamp(rgb.g + amount);
  const b = clamp(rgb.b + amount);
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

function blendHex(hexA, hexB, weightB) {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  if (!a || !b) return hexA;
  const mix = (x, y) =>
    Math.max(0, Math.min(255, Math.round(x * (1 - weightB) + y * weightB)));
  return `#${[mix(a.r, b.r), mix(a.g, b.g), mix(a.b, b.b)]
    .map((v) => v.toString(16).padStart(2, "0"))
    .join("")}`;
}

export function humanizeKey(key) {
  return String(key ?? "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[-_.]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function slugifyToken(parts) {
  return parts
    .join("-")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function extractPrimaryFamily(stack) {
  if (!stack) return "";
  const first = String(stack).split(",")[0].trim();
  return first.replace(/^["']|["']$/g, "").trim();
}

function normalizeFontStack(families) {
  if (Array.isArray(families)) {
    return families
      .map((f) => {
        const s = String(f).trim();
        if (!s) return "";
        if (
          s.includes(" ") &&
          !s.startsWith('"') &&
          !s.startsWith("'") &&
          ![
            "sans-serif",
            "serif",
            "monospace",
            "system-ui",
            "ui-monospace",
          ].includes(s.toLowerCase())
        ) {
          return `"${s}"`;
        }
        return s;
      })
      .filter(Boolean)
      .join(", ");
  }
  return String(families ?? "").trim();
}

function inferTypeRole(keyPath, stack, description = "") {
  const spacedKey = String(keyPath ?? "").replace(
    /([a-z0-9])([A-Z])/g,
    "$1 $2",
  );
  const keyText = `${spacedKey} ${description}`.toLowerCase();
  // Check explicit semantic key/description first (so "sans-serif" never misclassifies body as display)
  if (/\b(mono|monospace|code|masthead)\b/.test(keyText)) return "mono";
  if (
    /\b(body|paragraph|copy)\b/.test(keyText) ||
    (/\btext\b/.test(keyText) &&
      !/\b(display|headline|heading|title)\b/.test(keyText))
  ) {
    return "body";
  }
  if (/\b(display|headline|headlines|heading|title)\b/.test(keyText))
    return "display";
  if (/\b(label|labels|caption|meta|eyebrow|category)\b/.test(keyText))
    return "label";

  // Fall back to font stack families
  const stackLower = String(stack || "").toLowerCase();
  if (
    /\b(monospace|courier|jetbrains|plex mono|dm mono|space mono|menlo|consolas)\b/.test(
      stackLower,
    )
  ) {
    return "mono";
  }
  if (
    /\bsans-serif\b|\b(nunito|poppins|inter|helvetica|arial|dm sans|work sans)\b/.test(
      stackLower,
    )
  ) {
    return "body";
  }
  if (
    /(^|[^-])\bserif\b|\b(georgia|baskerville|garamond|playfair|fraunces|merriweather|runy)\b/.test(
      stackLower,
    )
  ) {
    return "display";
  }
  return "other";
}

function discoverMaterialFiles(packageDir, extRegex) {
  const materialsDir = path.join(packageDir, "materials");
  const realMaterialsDir = resolveContainedRealPath(materialsDir, packageDir);
  if (!realMaterialsDir) return [];
  try {
    if (!fs.statSync(realMaterialsDir).isDirectory()) return [];
  } catch {
    return [];
  }

  const results = [];
  const visitedDirs = new Set([realMaterialsDir]);

  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const full = path.join(dir, entry.name);
      const realFull = resolveContainedRealPath(full, packageDir);
      if (!realFull) continue;

      let stat;
      try {
        stat = fs.statSync(realFull);
      } catch {
        continue;
      }

      if (stat.isDirectory()) {
        if (visitedDirs.has(realFull)) continue;
        visitedDirs.add(realFull);
        walk(full);
      } else if (stat.isFile() && extRegex.test(entry.name)) {
        results.push({
          absPath: full,
          realPath: realFull,
          relPath: path.relative(packageDir, full).split(path.sep).join("/"),
          name: entry.name,
        });
      }
    }
  }
  walk(materialsDir);
  return results.sort((a, b) => a.relPath.localeCompare(b.relPath));
}

const SUPPORTED_FONT_EXTS = new Set([".woff2", ".woff", ".ttf", ".otf"]);

function readCssTokenFile(fileInfo, packageDir, allowedRoot = packageDir) {
  const realFile = resolveContainedRealFile(fileInfo.absPath, allowedRoot);
  if (!realFile) {
    return { fontFaces: [], rawVars: [] };
  }
  const css = fs.readFileSync(realFile, "utf8");
  const fontFaces = [];
  const rawVars = [];

  // Extract @font-face blocks
  const ffRegex = /@font-face\s*\{[\s\S]*?\}/gi;
  for (const ffMatch of css.matchAll(ffRegex)) {
    const block = ffMatch[0];
    const familyMatch = block.match(/font-family\s*:\s*([^;]+);/i);
    const urls = [];
    const urlRegex = /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi;
    for (const uMatch of block.matchAll(urlRegex)) {
      const rawUrl = uMatch[2];
      if (!/^https?:|^data:/i.test(rawUrl)) {
        const cleanUrl = rawUrl.split(/[?#]/, 1)[0];
        if (!cleanUrl) continue;
        const resolvedAbs = path.resolve(
          path.dirname(fileInfo.absPath),
          cleanUrl,
        );
        const realFont = resolveContainedRealFile(resolvedAbs, allowedRoot);
        if (!realFont) continue;
        const fontExt = path.extname(realFont).toLowerCase();
        if (!SUPPORTED_FONT_EXTS.has(fontExt)) continue;
        const relInsidePkg = resolveContainedRealFile(resolvedAbs, packageDir)
          ? path.relative(packageDir, resolvedAbs).split(path.sep).join("/")
          : `repo/${path.relative(fs.realpathSync(allowedRoot), realFont).split(path.sep).join("/")}`;
        urls.push({
          rawUrl,
          relFromPkg: relInsidePkg,
          resolvedAbs: realFont,
          allowedRoot,
        });
      }
    }
    fontFaces.push({
      source: fileInfo.relPath,
      family: familyMatch ? extractPrimaryFamily(familyMatch[1]) : "",
      rawBlock: block,
      urls,
    });
  }

  // Extract CSS custom properties from :root / theme blocks (first declaration wins within a file)
  const varRegex = /(--[a-zA-Z0-9_-]+)\s*:\s*([^;{}]+);/g;
  const seen = new Set();
  for (const vMatch of css.matchAll(varRegex)) {
    const varName = vMatch[1].trim();
    const value = vMatch[2].replace(/\s+/g, " ").trim();
    if (seen.has(varName)) continue;
    seen.add(varName);
    rawVars.push({ name: varName, value, source: fileInfo.relPath });
  }

  return { fontFaces, rawVars };
}

function resolveCssVarValue(rawValue, varMap, depth = 0, stack = new Set()) {
  if (depth > 8 || typeof rawValue !== "string") return rawValue;
  const trimmed = rawValue.trim();
  const singleVarMatch = trimmed.match(
    /^var\(\s*(--[a-zA-Z0-9_-]+)(?:\s*,\s*([^)]+))?\s*\)$/,
  );
  if (!singleVarMatch) return trimmed;

  const targetName = singleVarMatch[1];
  const fallback = singleVarMatch[2]?.trim() ?? null;
  if (stack.has(targetName)) return fallback ?? trimmed;

  const entry = varMap.get(targetName);
  if (!entry) return fallback ?? trimmed;

  const nextStack = new Set(stack);
  nextStack.add(targetName);
  return resolveCssVarValue(entry.value, varMap, depth + 1, nextStack);
}

/**
 * Merge CSS token files in explicit first-wins precedence order into a single
 * set of resolved variables, swatches, typography, scale, weights, and font faces.
 */
function mergeCssTokenFiles(cssFiles, packageDir) {
  const fontFaces = [];
  const mergedVarMap = new Map();
  const activeSources = new Set();

  for (const fileInfo of cssFiles) {
    const parsed = readCssTokenFile(
      fileInfo,
      packageDir,
      fileInfo.allowedRoot || packageDir,
    );
    if (parsed.fontFaces.length > 0) {
      activeSources.add(fileInfo.relPath);
      fontFaces.push(...parsed.fontFaces);
    }
    for (const v of parsed.rawVars) {
      // Explicit first-wins precedence across ordered CSS files
      if (mergedVarMap.has(v.name)) continue;
      mergedVarMap.set(v.name, v);
    }
  }

  const rawVars = [];
  const swatches = [];
  const typography = [];
  const typeScale = [];
  const typeWeights = [];
  let ctaRadius = null;

  for (const [varName, entry] of mergedVarMap.entries()) {
    const value = resolveCssVarValue(entry.value, mergedVarMap);
    rawVars.push({ name: varName, value, source: entry.source });

    const hex = normalizeHex(value);
    if (hex) {
      activeSources.add(entry.source);
      const cleanKey = varName.replace(/^--/, "");
      const segments = cleanKey.split("-");
      const group = segments.length > 1 ? segments[0] : "palette";
      swatches.push({
        id: cleanKey,
        name: humanizeKey(cleanKey.replace(/^(color|brand|palette)-/i, "")),
        token: varName,
        hex,
        group: humanizeKey(group),
        groupId: group.toLowerCase(),
        role: cleanKey,
        note: `Declared in ${entry.source}`,
      });
    } else if (
      /font|type/i.test(varName) &&
      !/size|scale|weight|height|spacing|tracking/i.test(varName) &&
      !/^(?:\d+(?:\.\d+)?(?:px|rem|em)|clamp\(|var\()/i.test(value)
    ) {
      const primary = extractPrimaryFamily(value);
      if (primary) {
        activeSources.add(entry.source);
        typography.push({
          id: varName.replace(/^--/, ""),
          role: inferTypeRole(varName, value),
          label: humanizeKey(
            varName.replace(/^--(font|type|brand)-?/i, "") || "Font",
          ),
          family: value,
          primaryFamily: primary,
          description: `Declared in ${entry.source}`,
          specs: {},
        });
      }
    } else if (/font-weight|weight/i.test(varName) && /^[1-9]00$/.test(value)) {
      activeSources.add(entry.source);
      typeWeights.push({
        id: varName.replace(/^--/, ""),
        token: varName,
        label: varName,
        value: Number(value),
      });
    } else if (
      /^--(font-size|text|type|header|heading|display|body|caption|label|title)/i.test(
        varName,
      ) &&
      !/family|weight|color|bg|background|line-height|tracking|spacing/i.test(
        varName,
      ) &&
      /(?:\d+(?:\.\d+)?(?:px|rem|em)|clamp\()/i.test(value)
    ) {
      activeSources.add(entry.source);
      const cleanName = varName.replace(/^--(font-size|text|type)-?/i, "");
      const isHeading = /hero|header|heading|display|title|h[1-6]/i.test(
        varName,
      );
      typeScale.push({
        id: varName.replace(/^--/, ""),
        token: varName,
        label: cleanName || varName.replace(/^--/, ""),
        value,
        previewPx: parsePreviewSizePx(value),
        role: isHeading
          ? "display"
          : /mono|code|caption|label/i.test(varName)
            ? "mono"
            : "body",
        family: null,
        weight: isHeading ? 700 : null,
        lineHeight: null,
        letterSpacing: null,
        textTransform: null,
      });
    } else if (
      /radius/i.test(varName) &&
      /btn|button|cta|control|pill/i.test(varName) &&
      !ctaRadius
    ) {
      activeSources.add(entry.source);
      ctaRadius = value;
    }
  }

  return {
    sources: [...activeSources],
    fontFaces,
    rawVars,
    swatches,
    typography,
    typeScale,
    typeWeights,
    ctaRadius,
  };
}

function parsePreviewSizePx(raw) {
  const s = String(raw || "").trim();
  const pxMatch = s.match(/(\d+(?:\.\d+)?)\s*px/i);
  if (pxMatch) return Number(pxMatch[1]);
  const remMatch = s.match(/(\d+(?:\.\d+)?)\s*rem/i);
  if (remMatch) return Math.round(Number(remMatch[1]) * 16);
  const rangeMatch = s.match(/^(\d+(?:\.\d+)?)(?:\s*[-–]\s*(\d+(?:\.\d+)?))?$/);
  if (rangeMatch) return Number(rangeMatch[2] || rangeMatch[1]);
  return null;
}

function isExcludedKey(key) {
  return /excluded|retired|avoid|forbidden|do[-_ ]?not[-_ ]?use/i.test(
    String(key),
  );
}

function collectColorSwatchesFromObject(obj, pathParts, swatches, excluded) {
  if (obj === null || obj === undefined) return;

  if (typeof obj === "string") {
    const hex = normalizeHex(obj);
    if (hex) {
      const groupId = pathParts.length > 1 ? pathParts[0] : "palette";
      const leaf = pathParts[pathParts.length - 1] || "color";
      swatches.push({
        id: pathParts.join("."),
        name: humanizeKey(leaf),
        token: `--brand-color-${slugifyToken(pathParts)}`,
        hex,
        group: humanizeKey(groupId),
        groupId: slugifyToken([groupId]),
        role: pathParts.join("."),
        note: "",
      });
    }
    return;
  }

  if (Array.isArray(obj)) {
    obj.forEach((item, idx) => {
      const hex =
        typeof item === "string"
          ? normalizeHex(item)
          : normalizeHex(item?.hex ?? item?.$value ?? item?.value);
      if (hex) {
        if (pathParts.some(isExcludedKey)) {
          excluded.push({
            hex,
            name:
              typeof item === "object" && item?.name
                ? item.name
                : hex.toUpperCase(),
            group: humanizeKey(pathParts[pathParts.length - 1] || "Excluded"),
            reason:
              typeof item === "object" ? item.reason || item.note || "" : "",
          });
        } else {
          const groupId = pathParts[0] || "palette";
          swatches.push({
            id: `${pathParts.join(".")}.${idx}`,
            name:
              typeof item === "object" && item?.name
                ? item.name
                : `${humanizeKey(pathParts[pathParts.length - 1])} ${idx + 1}`,
            token: `--brand-color-${slugifyToken([...pathParts, String(idx + 1)])}`,
            hex,
            group: humanizeKey(groupId),
            groupId: slugifyToken([groupId]),
            role: pathParts.join("."),
            note: typeof item === "object" ? item.use || item.note || "" : "",
          });
        }
      }
    });
    return;
  }

  if (typeof obj !== "object") return;

  // Check if this object itself is a leaf color token (`{ hex }`, `{ $value }`, `{ value }`)
  const directHex = normalizeHex(obj.hex ?? obj.$value ?? obj.value);
  if (directHex) {
    if (pathParts.some(isExcludedKey)) {
      excluded.push({
        hex: directHex,
        name:
          obj.name || humanizeKey(pathParts[pathParts.length - 1] || directHex),
        group: humanizeKey(pathParts[0] || "Excluded"),
        reason: obj.reason || obj.avoid || obj.note || obj.$description || "",
      });
      return;
    }
    const groupId = pathParts.length > 1 ? pathParts[0] : "palette";
    const leaf = pathParts[pathParts.length - 1] || "color";
    swatches.push({
      id: pathParts.join("."),
      name: obj.name ? humanizeKey(obj.name) : humanizeKey(leaf),
      token: obj.token || `--brand-color-${slugifyToken(pathParts)}`,
      hex: directHex,
      group: humanizeKey(groupId),
      groupId: slugifyToken([groupId]),
      role: obj.role || pathParts.join("."),
      note: obj.use || obj.note || obj.description || obj.$description || "",
    });
    return;
  }

  for (const [k, v] of Object.entries(obj)) {
    if (k.startsWith("$")) continue;
    if (isExcludedKey(k)) {
      if (Array.isArray(v)) {
        for (const item of v) {
          const hex =
            typeof item === "string"
              ? normalizeHex(item)
              : normalizeHex(item?.hex ?? item?.$value ?? item?.value);
          if (hex) {
            excluded.push({
              hex,
              name:
                typeof item === "object" && item?.name
                  ? item.name
                  : hex.toUpperCase(),
              group: humanizeKey(k),
              reason:
                typeof item === "object" ? item.reason || item.note || "" : "",
            });
          }
        }
      } else {
        collectColorSwatchesFromObject(
          v,
          [...pathParts, k],
          swatches,
          excluded,
        );
      }
      continue;
    }
    collectColorSwatchesFromObject(v, [...pathParts, k], swatches, excluded);
  }
}

function collectTypographyFromObject(obj, pathParts, out) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return;

  const rawFamily =
    obj.family ??
    obj.families ??
    obj.fontFamily ??
    obj.stack ??
    (typeof obj.$value === "string" ? obj.$value : null);
  if (
    rawFamily &&
    (typeof rawFamily === "string" || Array.isArray(rawFamily))
  ) {
    const stack = normalizeFontStack(rawFamily);
    const primary = extractPrimaryFamily(stack);
    if (primary) {
      const specs = {};
      for (const [k, v] of Object.entries(obj)) {
        if (
          [
            "family",
            "families",
            "fontFamily",
            "stack",
            "role",
            "description",
            "$value",
            "$type",
          ].includes(k)
        )
          continue;
        if (typeof v === "string" || typeof v === "number") {
          specs[k] = v;
        }
      }
      const id = pathParts.join(".");
      out.push({
        id,
        role: inferTypeRole(id, stack, obj.role || obj.description || ""),
        label: humanizeKey(pathParts.join(" ")),
        family: stack,
        primaryFamily: primary,
        description: obj.role || obj.description || obj.note || "",
        specs,
      });
      return;
    }
  }

  for (const [k, v] of Object.entries(obj)) {
    if (k.startsWith("$")) continue;
    collectTypographyFromObject(v, [...pathParts, k], out);
  }
}

function extractControlsFromJson(json) {
  const controls = {};
  const candidates = [
    json?.control?.cta,
    json?.controls?.cta,
    json?.structure?.ctaButton,
    json?.components?.button,
    json?.button,
  ].filter(Boolean);

  if (candidates.length > 0) {
    const src = candidates[0];
    const radius =
      src["border-radius"] ??
      src.borderRadius ??
      (src.borderRadiusPx !== undefined ? `${src.borderRadiusPx}px` : null);
    controls.cta = {
      background: normalizeHex(src.background ?? src.bg ?? ""),
      textColor: normalizeHex(
        src["text-color"] ?? src.textColor ?? src.color ?? "",
      ),
      border: src.border ?? null,
      borderRadius: radius ?? null,
      textTransform: src["text-transform"] ?? src.textTransform ?? null,
      fontWeight: src["font-weight"] ?? src.fontWeight ?? null,
      fontSize:
        src["font-size"] ?? (src.fontSizePx ? `${src.fontSizePx}px` : null),
      letterSpacing: src["letter-spacing"] ?? src.letterSpacing ?? null,
      note: src.note ?? "",
    };
  }
  return controls;
}

function collectTypeScaleAndWeightsFromJson(json, typography) {
  const typeScale = [];
  const typeWeights = [];
  const seenScale = new Set();
  const seenWeights = new Set();

  const typeRoot = json?.type ?? json?.typography ?? json?.fonts ?? {};

  // 1. Explicit scale maps (e.g. typography.scale, typography.headers, fontSizes)
  const scaleMaps = [
    typeRoot?.scale,
    typeRoot?.sizes,
    typeRoot?.fontSizes,
    typeRoot?.headers,
    typeRoot?.headings,
    json?.fontSizes,
    json?.typeScale,
  ].filter((m) => m && typeof m === "object" && !Array.isArray(m));

  for (const map of scaleMaps) {
    for (const [k, raw] of Object.entries(map)) {
      if (k.startsWith("$") || seenScale.has(k.toLowerCase())) continue;
      if (typeof raw === "string" || typeof raw === "number") {
        const valStr =
          typeof raw === "number" ? `${raw}px` : String(raw).trim();
        if (!/\d/.test(valStr)) continue;
        seenScale.add(k.toLowerCase());
        const isHeading = /hero|header|heading|display|title|h[1-6]/i.test(k);
        typeScale.push({
          id: slugifyToken([k]),
          token: k.startsWith("--") ? k : null,
          label: k,
          value: valStr,
          previewPx: parsePreviewSizePx(valStr),
          role: isHeading
            ? "display"
            : /mono|code|caption|label/i.test(k)
              ? "mono"
              : "body",
          family: null,
          weight: isHeading ? 700 : null,
          lineHeight: null,
          letterSpacing: null,
          textTransform: null,
        });
      } else if (raw && typeof raw === "object" && !Array.isArray(raw)) {
        const rawSize =
          raw.size ?? raw.fontSize ?? raw.fontSizePx ?? raw.$value;
        if (rawSize === undefined || rawSize === null) continue;
        const sizeStr =
          typeof rawSize === "number" ? `${rawSize}px` : String(rawSize).trim();
        seenScale.add(k.toLowerCase());
        const isHeading = /hero|header|heading|display|title|h[1-6]/i.test(k);
        const extras = [
          sizeStr,
          raw.lineHeight ? `lh ${raw.lineHeight}` : null,
          raw.fontWeight || raw.weight
            ? `wt ${raw.fontWeight || raw.weight}`
            : null,
          raw.textTransform ? String(raw.textTransform) : null,
        ].filter(Boolean);
        typeScale.push({
          id: slugifyToken([k]),
          token: raw.token || (k.startsWith("--") ? k : null),
          label: raw.label || k,
          value: extras.join(" · "),
          previewPx: parsePreviewSizePx(sizeStr),
          role: raw.role || (isHeading ? "display" : "body"),
          family: raw.family ? normalizeFontStack(raw.family) : null,
          weight: raw.fontWeight || raw.weight || (isHeading ? 700 : null),
          lineHeight: raw.lineHeight ?? null,
          letterSpacing: raw.letterSpacing ?? null,
          textTransform: raw.textTransform ?? null,
        });
      }
    }
  }

  // 2. Explicit weight maps (e.g. typography.weights, fontWeights)
  const weightMaps = [
    typeRoot?.weights,
    typeRoot?.fontWeights,
    json?.fontWeights,
    json?.weights,
  ].filter((m) => m && typeof m === "object" && !Array.isArray(m));
  for (const map of weightMaps) {
    for (const [k, raw] of Object.entries(map)) {
      if (k.startsWith("$")) continue;
      const val =
        typeof raw === "object" && raw !== null
          ? (raw.$value ?? raw.value)
          : raw;
      const num = Number(val);
      if (!Number.isFinite(num) || num < 100 || num > 900) continue;
      const keyNorm = k.toLowerCase();
      if (seenWeights.has(keyNorm)) continue;
      seenWeights.add(keyNorm);
      typeWeights.push({
        id: slugifyToken([k]),
        token: k.startsWith("--") ? k : `--font-weight-${slugifyToken([k])}`,
        label: k.startsWith("--") ? k : `--font-weight-${slugifyToken([k])}`,
        value: num,
      });
    }
  }

  // 3. Fallback to typography role entries that carry explicit size/scale/observed specs
  if (typeScale.length === 0) {
    for (const t of typography) {
      const sp = t.specs || {};
      const rawSize =
        sp.fontSize ??
        (sp.fontSizePx !== undefined ? `${sp.fontSizePx}px` : null) ??
        sp.size ??
        (typeof sp.observed === "string" && /\d+\s*px/i.test(sp.observed)
          ? sp.observed
          : null) ??
        sp.scale ??
        null;
      if (!rawSize) continue;

      const sizeStr = String(rawSize).trim();
      const parts = [
        sizeStr,
        sp.lineHeight !== undefined && !sizeStr.includes("/")
          ? `lh ${sp.lineHeight}`
          : null,
        sp.fontWeight !== undefined && !/weight/i.test(sizeStr)
          ? `wt ${sp.fontWeight}`
          : null,
        sp.textTransform ? String(sp.textTransform) : null,
      ].filter(Boolean);

      const previewPx =
        parsePreviewSizePx(sizeStr) ??
        (sizeStr === "extreme"
          ? 36
          : sizeStr === "large"
            ? 30
            : t.role === "display"
              ? 28
              : 16);

      const weightNum =
        sp.fontWeight && /^\d+$/.test(String(sp.fontWeight))
          ? Number(sp.fontWeight)
          : typeof sp.observed === "string" &&
              /weight\s+(\d{3})/i.test(sp.observed)
            ? Number(sp.observed.match(/weight\s+(\d{3})/i)[1])
            : null;

      typeScale.push({
        id: t.id,
        token: null,
        label: t.label,
        value: parts.join(" · "),
        previewPx,
        role: t.role,
        family: t.family,
        weight: weightNum,
        lineHeight: sp.lineHeight ?? null,
        letterSpacing:
          sp.letterSpacing ??
          (sp.letterSpacingPx ? `${sp.letterSpacingPx}px` : null),
        textTransform: sp.textTransform ?? null,
      });
    }
  }

  typeWeights.sort((a, b) => a.value - b.value);
  return { typeScale, typeWeights };
}

function parseJsonTokenFile(fileInfo, allowedRoot) {
  const realFile = resolveContainedRealFile(fileInfo.absPath, allowedRoot);
  if (!realFile) return null;
  let json;
  try {
    json = JSON.parse(fs.readFileSync(realFile, "utf8"));
  } catch {
    return null;
  }

  const directions = [];
  const excludedColors = [];
  const typography = [];

  // 1. Check for multi-direction palettes (e.g. `directions.classic.palette`)
  const modeContainer = json.directions ?? json.modes ?? json.themes;
  if (
    modeContainer &&
    typeof modeContainer === "object" &&
    !Array.isArray(modeContainer)
  ) {
    for (const [dirKey, dirVal] of Object.entries(modeContainer)) {
      if (!dirVal || typeof dirVal !== "object") continue;
      const paletteNode =
        dirVal.palette ?? dirVal.color ?? dirVal.colors ?? dirVal;
      const swatches = [];
      collectColorSwatchesFromObject(paletteNode, [], swatches, excludedColors);
      if (swatches.length > 0) {
        directions.push({
          id: slugifyToken([dirKey]),
          label: humanizeKey(dirKey),
          swatches,
        });
      }
    }
  }

  // 2. Check for single palette (`color`, `colors`, `palette`)
  if (directions.length === 0) {
    const colorRoot = json.color ?? json.colors ?? json.palette;
    if (colorRoot && typeof colorRoot === "object") {
      const swatches = [];
      collectColorSwatchesFromObject(colorRoot, [], swatches, excludedColors);
      if (swatches.length > 0) {
        directions.push({
          id: "default",
          label: "Brand Palette",
          swatches,
        });
      }
    }
  }

  // 3. Typography
  const typeRoot = json.type ?? json.typography ?? json.fonts;
  if (typeRoot && typeof typeRoot === "object") {
    collectTypographyFromObject(typeRoot, [], typography);
  }
  const { typeScale, typeWeights } = collectTypeScaleAndWeightsFromJson(
    json,
    typography,
  );

  // 4. Controls
  const controls = extractControlsFromJson(json);

  return {
    source: fileInfo.relPath,
    directions,
    excludedColors,
    typography,
    typeScale,
    typeWeights,
    controls,
  };
}

function extractProseTokens(nodes, localFonts) {
  const swatches = [];
  const typography = [];
  const seenHex = new Set();

  // Prioritize token/color/palette/cover nodes
  const colorNodes = nodes
    .filter((n) => /token|color|palette|brand|index/i.test(n.id))
    .sort((a, b) => {
      const score = (id) =>
        /token/.test(id) ? 0 : /color|palette/.test(id) ? 1 : 2;
      return score(a.id) - score(b.id);
    });

  for (const node of colorNodes) {
    // Only scan non-misuse / non-never prose to avoid capturing prohibited colors
    const safeText = (node.sections?.main || [])
      .map((s) => `${s.heading || ""}\n${s.body || ""}`)
      .join("\n");
    const sourceText = safeText || node.body || "";

    // Find `#RRGGBB` occurrences with short preceding context for a clean label
    const lines = sourceText.split("\n");
    for (const line of lines) {
      if (
        /never|not |avoid|excluded|prohibited/i.test(line) &&
        !/black `#000000`|white `#ffffff`/i.test(line)
      ) {
        continue;
      }
      const hexMatches = [
        ...line.matchAll(
          /(?:([A-Za-z][A-Za-z0-9\s/-]{1,28}?)\s+)?`?(#[0-9a-fA-F]{6}|#[0-9a-fA-F]{3})`?/g,
        ),
      ];
      for (const m of hexMatches) {
        const hex = normalizeHex(m[2]);
        if (!hex || seenHex.has(hex)) continue;
        seenHex.add(hex);

        const rawLabel = (m[1] || "")
          .replace(/^(and|or|with|uses?|in|for|the|is|are|color:?)\s+/i, "")
          .replace(/[*_`:-]+/g, " ")
          .trim();
        const label =
          rawLabel && rawLabel.length >= 3 && rawLabel.length <= 28
            ? humanizeKey(rawLabel)
            : hex === "#000000"
              ? "Black"
              : hex === "#ffffff"
                ? "White"
                : hex.toUpperCase();

        swatches.push({
          id: `prose.${slugifyToken([label, hex.slice(1)])}`,
          name: label,
          token: `--brand-color-${slugifyToken([label])}`,
          hex,
          group: "Palette",
          groupId: "palette",
          role: label.toLowerCase(),
          note: "",
        });
      }
    }
  }

  // Prose typography fallback (e.g. `asset.brand-fonts` / `asset.brand-tokens`)
  const fontNodes = nodes.filter((n) => /font|type|token/i.test(n.id));
  const combinedFontProse = fontNodes.map((n) => n.body || "").join("\n");

  // 1. Add bundled local fonts first
  for (const font of localFonts) {
    const isDisplay = /display|headline|logotype|wordmark/i.test(
      combinedFontProse,
    );
    typography.push({
      id: `local.${slugifyToken([font.family])}`,
      role: isDisplay ? "display" : "other",
      label: isDisplay ? "Display" : font.family,
      family: `"${font.family}", Georgia, serif`,
      primaryFamily: font.family,
      description: `Bundled local font (${font.files.map((f) => f.format).join(", ")})`,
      specs: {},
    });
  }

  // 2. Detect well-known Google fonts mentioned in font/type prose
  for (const gf of KNOWN_GOOGLE_FONTS) {
    const re = new RegExp(
      `\\b${gf.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`,
      "i",
    );
    if (
      re.test(combinedFontProse) &&
      !typography.some(
        (t) => t.primaryFamily.toLowerCase() === gf.toLowerCase(),
      )
    ) {
      const role = /body|paragraph|label|ui|numeral/i.test(combinedFontProse)
        ? "body"
        : inferTypeRole(gf, gf);
      typography.push({
        id: `prose.${slugifyToken([gf])}`,
        role,
        label: role === "body" ? "Body & UI" : gf,
        family: `"${gf}", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`,
        primaryFamily: gf,
        description: "Referenced in brand typography guidance",
        specs: {},
      });
    }
  }

  return { swatches, typography };
}

function groupSwatches(swatches, bgHex) {
  const groupMap = new Map();
  for (const sw of swatches) {
    const gid = sw.groupId || "palette";
    if (!groupMap.has(gid)) {
      groupMap.set(gid, {
        id: gid,
        label: sw.group || humanizeKey(gid),
        swatches: [],
      });
    }
    const onWhite = contrastRatio(sw.hex, "#ffffff");
    const onBlack = contrastRatio(sw.hex, "#000000");
    const onBg = contrastRatio(sw.hex, bgHex);
    const recommendedInk = bestTextColor(sw.hex, "#141414", "#ffffff");

    groupMap.get(gid).swatches.push({
      id: sw.id,
      name: sw.name,
      token: sw.token,
      hex: sw.hex,
      role: sw.role,
      note: sw.note || "",
      contrast: {
        onWhite,
        onBlack,
        onBg,
        recommendedInk,
        gradeOnWhite: wcagGrade(onWhite),
        gradeOnBlack: wcagGrade(onBlack),
        gradeOnBg: wcagGrade(onBg),
      },
    });
  }
  return [...groupMap.values()];
}

function resolveSemanticThemeVars(
  swatches,
  typography,
  controls,
  localFonts,
  directionId = "default",
) {
  const byHint = (regex, filterFn = () => true) =>
    swatches.find(
      (s) =>
        regex.test(`${s.id} ${s.name} ${s.role} ${s.groupId}`) && filterFn(s),
    );

  // 1. Background: prefer ground/background (excluding darkBand/ticket/outer/cta)
  const bgSwatch =
    byHint(
      /(^|\.)(ground|background|canvas|page|off-white|parchment)/i,
      (s) => !/darkband|ticket|outer|cta|button/i.test(s.id),
    ) ??
    byHint(
      /white|paper|cream|ivory/i,
      (s) => !/darkband|ticket|cta/i.test(s.id),
    ) ??
    [...swatches].sort(
      (a, b) => relativeLuminance(b.hex) - relativeLuminance(a.hex),
    )[0];

  const bg = bgSwatch?.hex || "#f8f8f6";
  const bgLum = relativeLuminance(bg);
  const isDark = bgLum < 0.35;

  // 2. Surface (cards, panels)
  const surfaceSwatch = byHint(
    /(outerbackground|surface|card|panel|secondary)/i,
    (s) => s.hex !== bg && !/ticketaccent/i.test(s.id),
  );
  let surface = surfaceSwatch?.hex;
  if (!surface) {
    if (isDark) {
      surface = shiftHex(bg, 16);
    } else if (bgLum > 0.96) {
      // Pure white bg -> crisp off-white surface
      const graySwatch = byHint(/gray|grey|divider|border/i);
      surface = graySwatch ? blendHex(bg, graySwatch.hex, 0.35) : "#f4f4f5";
    } else {
      // Warm off-white / parchment bg -> subtly lifted warm surface
      surface = blendHex(bg, "#ffffff", 0.55);
    }
  }
  const surfaceAlt = isDark
    ? shiftHex(surface, 12)
    : blendHex(bg, "#000000", 0.045);

  // 3. Ink (primary readable text >= 7 contrast if possible, minimum 4.5)
  const inkCandidates = swatches
    .filter((s) =>
      /foreground|near-black|ink|text|black|espresso/i.test(
        `${s.id} ${s.name} ${s.role}`,
      ),
    )
    .filter((s) => !/muted|darkband|cta|ticket/i.test(s.id))
    .sort((a, b) => contrastRatio(b.hex, bg) - contrastRatio(a.hex, bg));

  let ink =
    inkCandidates.find((s) => contrastRatio(s.hex, bg) >= 7)?.hex ??
    inkCandidates.find((s) => contrastRatio(s.hex, bg) >= 4.5)?.hex;

  if (!ink) {
    const highestContrast = [...swatches].sort(
      (a, b) => contrastRatio(b.hex, bg) - contrastRatio(a.hex, bg),
    )[0];
    ink =
      highestContrast && contrastRatio(highestContrast.hex, bg) >= 7
        ? highestContrast.hex
        : isDark
          ? "#f4f1ea"
          : "#181818";
  }

  // 4. Muted Ink (must still meet WCAG AA >= 4.5 against bg and surface)
  const mutedSwatch = byHint(
    /muted|warm-grey|stone|secondary-text|grey|gray/i,
    (s) => !/darkband|border|divider/i.test(s.id),
  );
  let inkMuted = mutedSwatch?.hex;
  if (!inkMuted || contrastRatio(inkMuted, bg) < 4.5) {
    // Nudge muted ink toward primary ink until contrast >= 4.8
    let candidate = inkMuted || blendHex(ink, bg, 0.42);
    for (
      let step = 0.15;
      step <= 0.95 && contrastRatio(candidate, bg) < 4.8;
      step += 0.1
    ) {
      candidate = blendHex(candidate, ink, step);
    }
    inkMuted = candidate;
  }

  // 5. Border (word-boundary border/divider first, never text tokens or outerBackground linen)
  const borderSwatch =
    byHint(
      /\b(border|divider|hairline|stroke|rule)\b/i,
      (s) => s.hex !== bg && s.hex !== ink && !/\btext\b/i.test(s.groupId),
    ) ??
    byHint(
      /\b(gray|grey)\b/i,
      (s) =>
        s.hex !== bg &&
        s.hex !== ink &&
        !/\btext\b/i.test(s.groupId) &&
        contrastRatio(s.hex, bg) <= 2.2,
    );
  const border = borderSwatch?.hex || blendHex(bg, ink, isDark ? 0.2 : 0.14);

  // 6. Accent / Action color
  const accentSwatch =
    byHint(
      /(^|\.)(action|cta\.background|golden|accent|primary|brand)/i,
      (s) => s.hex !== bg && s.hex !== ink,
    ) ??
    swatches.find((s) => colorSaturation(s.hex) > 0.25 && s.hex !== bg) ??
    null;

  const accent = accentSwatch?.hex || ink;

  // 7. Guaranteed-readable accent ink (>= 4.5 contrast on accent)
  let accentInk = controls?.cta?.textColor || null;
  if (!accentInk || contrastRatio(accentInk, accent) < 4.5) {
    const darkInk = isDark ? bg : ink;
    const darkOption =
      contrastRatio(darkInk, accent) >= 4.5 ? darkInk : "#111111";
    accentInk = bestTextColor(accent, darkOption, "#ffffff");
  }

  // 8. Editorial accent (headings / provenance / links readable on bg)
  const editorialSwatch =
    byHint(
      /editorial|oxblood|serif|terracotta|rust/i,
      (s) => contrastRatio(s.hex, bg) >= 4.5,
    ) ?? (contrastRatio(accent, bg) >= 4.5 ? { hex: accent } : null);
  const editorial = editorialSwatch?.hex || ink;

  // 9. Typography vars (respect direction-specific display entry like `nightDisplay` when active)
  const dirSpecificDisplay =
    directionId && directionId !== "default"
      ? typography.find(
          (t) =>
            t.role === "display" &&
            new RegExp(`^${directionId}`, "i").test(t.id),
        )
      : null;
  const displayEntry =
    dirSpecificDisplay ??
    typography.find(
      (t) => t.role === "display" && !/^(night|dark)/i.test(t.id),
    ) ??
    typography.find((t) => t.role === "display") ??
    (localFonts[0]
      ? { family: `"${localFonts[0].family}", Georgia, serif` }
      : null);
  const bodyEntry = typography.find((t) => t.role === "body");
  const monoEntry = typography.find((t) => t.role === "mono");

  const fontDisplay =
    displayEntry?.family || 'Georgia, "Times New Roman", serif';
  const fontBody =
    bodyEntry?.family ||
    '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  const fontMono =
    monoEntry?.family ||
    "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";

  // 10. Radii
  const radiusControl =
    controls?.cta?.borderRadius ||
    (colorSaturation(accent) === 0 ? "2px" : "6px");
  const radiusCard =
    radiusControl === "999px"
      ? "12px"
      : radiusControl === "20px"
        ? "12px"
        : radiusControl === "2px"
          ? "2px"
          : "8px";

  return {
    "--brand-bg": bg,
    "--brand-surface": surface,
    "--brand-surface-alt": surfaceAlt,
    "--brand-ink": ink,
    "--brand-ink-muted": inkMuted,
    "--brand-border": border,
    "--brand-accent": accent,
    "--brand-accent-ink": accentInk,
    "--brand-editorial": editorial,
    "--brand-font-display": fontDisplay,
    "--brand-font-body": fontBody,
    "--brand-font-mono": fontMono,
    "--brand-radius-control": radiusControl,
    "--brand-radius-card": radiusCard,
  };
}

function discoverDeclaredCssFiles(packageDir, repoRoot, nodes) {
  if (!Array.isArray(nodes) || nodes.length === 0) return [];
  const effectiveRoot = repoRoot
    ? path.resolve(repoRoot)
    : path.resolve(packageDir);
  const realRoot = resolveContainedRealPath(effectiveRoot, effectiveRoot);
  if (!realRoot) return [];

  const results = [];
  const seenRealPaths = new Set();
  const orderedNodes = [...nodes].sort((a, b) =>
    String(a.id || "").localeCompare(String(b.id || "")),
  );

  for (const node of orderedNodes) {
    for (const material of node.materials || []) {
      const locator =
        typeof material === "string"
          ? material.trim()
          : String(material?.locator || "").trim();
      if (!locator || !/\.css$/i.test(locator)) continue;
      if (classifyMaterialLocator(locator).kind !== "local") continue;

      const resolved = resolveLocalMaterialLocator(locator, {
        packageDir: path.resolve(packageDir),
        repoRoot: realRoot,
      });
      const candidateAbs = path.resolve(realRoot, resolved.pattern);
      const realFile = resolveContainedRealFile(candidateAbs, realRoot);
      if (!realFile || seenRealPaths.has(realFile)) continue;
      seenRealPaths.add(realFile);

      results.push({
        absPath: candidateAbs,
        realPath: realFile,
        relPath: path.relative(realRoot, realFile).split(path.sep).join("/"),
        name: path.basename(realFile),
        allowedRoot: realRoot,
      });
    }
  }

  return results;
}

export function extractTokens({
  packageDir,
  repoRoot = null,
  nodes,
  localFonts = [],
}) {
  const sources = [];
  const cssFontFaces = [];
  const rawCssVars = [];
  let rawDirections = [];
  const excludedColors = [];
  const typography = [];
  const typeScale = [];
  const typeWeights = [];
  let controls = {};

  // Step 1: CSS token files (bundled materials first, then declared repo-relative stylesheets,
  // merged into one `default` direction with explicit first-wins precedence)
  const bundledCssFiles = discoverMaterialFiles(packageDir, /\.css$/i).filter(
    (f) => /token|theme|brand|color|palette|var|style/i.test(f.relPath),
  );
  const declaredCssFiles = discoverDeclaredCssFiles(
    packageDir,
    repoRoot,
    nodes,
  );
  const cssFiles = [];
  const seenCssRealPaths = new Set();
  for (const fileInfo of [...bundledCssFiles, ...declaredCssFiles]) {
    if (fileInfo.realPath && seenCssRealPaths.has(fileInfo.realPath)) continue;
    if (fileInfo.realPath) seenCssRealPaths.add(fileInfo.realPath);
    cssFiles.push(fileInfo);
  }
  if (cssFiles.length > 0) {
    const mergedCss = mergeCssTokenFiles(cssFiles, packageDir);
    sources.push(...mergedCss.sources);
    cssFontFaces.push(...mergedCss.fontFaces);
    rawCssVars.push(...mergedCss.rawVars);
    if (mergedCss.swatches.length > 0) {
      rawDirections.push({
        id: "default",
        label: "Brand Palette",
        swatches: mergedCss.swatches,
      });
    }
    typography.push(...mergedCss.typography);
    typeScale.push(...mergedCss.typeScale);
    typeWeights.push(...mergedCss.typeWeights);
    if (mergedCss.ctaRadius && !controls.cta) {
      controls.cta = { borderRadius: mergedCss.ctaRadius };
    }
  }

  // Step 2: JSON token files
  const jsonFiles = discoverMaterialFiles(packageDir, /\.json$/i).filter((f) =>
    /token|brand|color|palette|theme/i.test(f.relPath),
  );
  for (const fileInfo of jsonFiles) {
    const parsed = parseJsonTokenFile(fileInfo, packageDir);
    if (!parsed) continue;
    if (
      parsed.directions.length > 0 ||
      parsed.typography.length > 0 ||
      parsed.typeScale.length > 0 ||
      parsed.typeWeights.length > 0 ||
      parsed.excludedColors.length > 0
    ) {
      sources.push(fileInfo.relPath);
      if (rawDirections.length === 0 && parsed.directions.length > 0) {
        rawDirections = parsed.directions;
      } else if (parsed.directions.length > 1) {
        // Multi-direction JSON takes precedence over single flat CSS list
        rawDirections = parsed.directions;
      }
      excludedColors.push(...parsed.excludedColors);
      for (const t of parsed.typography) {
        if (!typography.some((e) => e.id === t.id)) typography.push(t);
      }
      for (const s of parsed.typeScale) {
        if (!typeScale.some((e) => e.id === s.id)) typeScale.push(s);
      }
      for (const w of parsed.typeWeights) {
        if (!typeWeights.some((e) => e.id === w.id)) typeWeights.push(w);
      }
      if (parsed.controls?.cta) {
        controls = { ...controls, ...parsed.controls };
      }
    }
  }

  // Step 3: Prose fallback when colors or typography are missing
  if (rawDirections.length === 0 || typography.length === 0) {
    const prose = extractProseTokens(nodes, localFonts);
    if (rawDirections.length === 0 && prose.swatches.length > 0) {
      sources.push("prose-fallback");
      rawDirections.push({
        id: "default",
        label: "Brand Palette",
        swatches: prose.swatches,
      });
    }
    if (typography.length === 0 && prose.typography.length > 0) {
      typography.push(...prose.typography);
    }
  }

  // Guarantee at least one direction exists even for a brand with unanswered starter color chapter
  if (rawDirections.length === 0) {
    rawDirections.push({
      id: "default",
      label: "Provisional Palette",
      swatches: [],
    });
  }

  // Deduplicate excluded colors by hex
  const dedupExcluded = [];
  const seenExcl = new Set();
  for (const ex of excludedColors) {
    if (seenExcl.has(ex.hex)) continue;
    seenExcl.add(ex.hex);
    dedupExcluded.push(ex);
  }

  // Step 4: Resolve semantic theme vars + enrich swatches with WCAG contrast ratios
  const byDirection = {};
  const directions = rawDirections.map((dir) => {
    const vars = resolveSemanticThemeVars(
      dir.swatches,
      typography,
      controls,
      localFonts,
      dir.id,
    );
    byDirection[dir.id] = vars;
    return {
      id: dir.id,
      label: dir.label,
      swatchCount: dir.swatches.length,
      groups: groupSwatches(dir.swatches, vars["--brand-bg"]),
    };
  });

  const defaultDirId = directions[0].id;
  const defaultVars = byDirection[defaultDirId];

  // Detect Google Fonts referenced in typography that are NOT locally bundled
  const localFamilyLower = new Set(
    localFonts.map((f) => f.family.toLowerCase()),
  );
  const googleFonts = [];
  for (const t of typography) {
    const fam = t.primaryFamily;
    if (
      fam &&
      KNOWN_GOOGLE_FONTS.has(fam) &&
      !localFamilyLower.has(fam.toLowerCase()) &&
      !googleFonts.includes(fam)
    ) {
      googleFonts.push(fam);
    }
  }

  return {
    sources,
    directions,
    excludedColors: dedupExcluded,
    typography,
    typeScale,
    typeWeights,
    controls,
    cssFontFaces,
    rawCssVars,
    themeVars: {
      defaultDirection: defaultDirId,
      default: defaultVars,
      byDirection,
    },
    googleFonts,
  };
}
