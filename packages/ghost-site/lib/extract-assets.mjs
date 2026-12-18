/**
 * Generic local asset discoverer & copier for Ghost packages.
 * Discovers:
 *   - Local fonts (.woff2, .woff, .ttf, .otf) -> generates @font-face rules
 *   - Logos / marks (ghost.asset-cache/v1 manifests or materials/ SVG/PNG discovery)
 *   - Applications / examples (image gallery + live HTML examples)
 *   - Font files referenced by CSS token files
 */

import fs from "node:fs";
import path from "node:path";
import { find, generate, parse as parseCss } from "css-tree";
import {
  parse as parseHtml,
  parseFragment as parseHtmlFragment,
  serialize as serializeHtml,
} from "parse5";
import {
  humanizeKey,
  normalizeHex,
  relativeLuminance,
} from "./extract-tokens.mjs";
import {
  discoverBundledMaterials,
  resolveContainedRealFile,
} from "./fs-safe.mjs";
import { parseYaml } from "./yaml.mjs";

const FONT_EXTS = new Map([
  [".woff2", "woff2"],
  [".woff", "woff"],
  [".ttf", "truetype"],
  [".otf", "opentype"],
]);

const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"]);
const EXAMPLE_IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"]);
const HTML_EXTS = new Set([".html", ".htm", ".xhtml"]);
const SVG_EXTS = new Set([".svg"]);
const HTML_NS = "http://www.w3.org/1999/xhtml";
const SVG_NS = "http://www.w3.org/2000/svg";
const XLINK_NS = "http://www.w3.org/1999/xlink";
const XMLNS_NS = "http://www.w3.org/2000/xmlns/";

const LOGO_PATH_RE =
  /(?:^|\/)(?:logo|logos|marks?|wordmarks?|crests?|jewels?)(?:\/|$)/i;
const LOGO_FILE_RE =
  /(?:logo|wordmark|mark|symbol|crest|jewel|lockup|emblem|monogram|figure)/i;
const ICON_PATH_RE = /(?:^|\/)(?:icons?|symbols?|glyphs?)(?:\/|$)/i;
const EXAMPLE_DIR_RE =
  /(?:^|\/)(?:examples|captures|exemplars|gallery|samples|applications|ref)(?:\/|$)/i;

export const HTML_EXAMPLE_CSP =
  "default-src 'none'; style-src 'unsafe-inline' 'self' https: data:; font-src 'self' https: data:; img-src 'self' https: data:; script-src 'none'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none';";

function resolveAssetDestination(assetRelPath, generatedDir) {
  const assetsRoot = path.resolve(generatedDir, "assets");
  const target = path.resolve(assetsRoot, assetRelPath);
  if (target !== assetsRoot && !target.startsWith(assetsRoot + path.sep)) {
    throw new Error(
      `Refusing to write asset outside generated/assets: ${assetRelPath}`,
    );
  }
  return { assetsRoot, target };
}

function isHtmlAssetPath(filePath) {
  return HTML_EXTS.has(path.extname(String(filePath || "")).toLowerCase());
}

function isSvgAssetPath(filePath) {
  return SVG_EXTS.has(path.extname(String(filePath || "")).toLowerCase());
}

function copyAssetFile(realPath, assetRelPath, generatedDir) {
  if (isHtmlAssetPath(realPath) || isHtmlAssetPath(assetRelPath)) {
    return writeSanitizedHtmlAsset(realPath, assetRelPath, generatedDir);
  }
  if (isSvgAssetPath(realPath) || isSvgAssetPath(assetRelPath)) {
    return writeSanitizedSvgAsset(realPath, assetRelPath, generatedDir);
  }
  const { assetsRoot, target } = resolveAssetDestination(
    assetRelPath,
    generatedDir,
  );
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(realPath, target);
  const stat = fs.statSync(realPath);
  const normalizedRel = path
    .relative(assetsRoot, target)
    .split(path.sep)
    .join("/");
  return {
    assetPath: `assets/${normalizedRel}`,
    sizeBytes: stat.size,
  };
}

function stripControlAndWhitespace(str) {
  let out = "";
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code > 32 && code !== 127) {
      out += str[i];
    }
  }
  return out;
}

function isDangerousUri(rawValue) {
  const decoded = decodeHtmlEntities(String(rawValue || ""));
  const compact = stripControlAndWhitespace(decoded).toLowerCase();
  if (
    compact.startsWith("javascript:") ||
    compact.startsWith("vbscript:") ||
    compact.startsWith("livescript:")
  ) {
    return true;
  }
  if (compact.startsWith("data:")) {
    if (
      /^data:(?:image\/(?:png|jpeg|jpg|gif|webp|avif)|font\/(?:woff2|woff|ttf|otf));/i.test(
        compact,
      )
    ) {
      return false;
    }
    return true;
  }
  return false;
}

function sanitizeCssText(css) {
  return String(css || "")
    .replace(/expression\s*\([^)]*\)/gi, "none")
    .replace(/-moz-binding\s*:[^;}"']*/gi, "")
    .replace(/\bbehavior\s*:[^;}"']*/gi, "")
    .replace(/@import\s+(?:url\()?["']?([^"')]+)["']?\)?[^;]*;/gi, (m, u) =>
      isDangerousUri(u) ? "" : m,
    )
    .replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (m, _q, u) =>
      isDangerousUri(u) ? "none" : m,
    );
}

const DANGEROUS_HTML_TAGS = new Set([
  "script",
  "noscript",
  "iframe",
  "frame",
  "frameset",
  "object",
  "embed",
  "applet",
  "foreignobject",
  "portal",
  "base",
  "math",
]);

const HTML_URL_ATTRS = new Set([
  "href",
  "src",
  "xlink:href",
  "action",
  "poster",
  "data",
  "background",
  "cite",
  "longdesc",
]);

const ALLOWED_SVG_ELEMENTS = new Set([
  "svg",
  "g",
  "defs",
  "symbol",
  "title",
  "desc",
  "clippath",
  "mask",
  "pattern",
  "switch",
  "path",
  "circle",
  "ellipse",
  "rect",
  "line",
  "polyline",
  "polygon",
  "lineargradient",
  "radialgradient",
  "stop",
  "filter",
  "feblend",
  "fecolormatrix",
  "fecomponenttransfer",
  "fecomposite",
  "feconvolvematrix",
  "fediffuselighting",
  "fedisplacementmap",
  "fedistantlight",
  "fedropshadow",
  "feflood",
  "fefunca",
  "fefuncb",
  "fefuncg",
  "fefuncr",
  "fegaussianblur",
  "femerge",
  "femergenode",
  "femorphology",
  "feoffset",
  "fepointlight",
  "fespecularlighting",
  "fespotlight",
  "fetile",
  "feturbulence",
  "text",
  "tspan",
  "textpath",
  "use",
]);

const SAFE_SVG_STYLE_PROPS = new Set([
  "fill",
  "fill-opacity",
  "fill-rule",
  "stroke",
  "stroke-width",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-miterlimit",
  "stroke-dasharray",
  "stroke-dashoffset",
  "stroke-opacity",
  "opacity",
  "stop-color",
  "stop-opacity",
  "color",
  "visibility",
  "clip-rule",
  "mix-blend-mode",
  "isolation",
  "vector-effect",
  "paint-order",
  "shape-rendering",
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "letter-spacing",
  "text-anchor",
  "dominant-baseline",
]);

const LOCAL_FRAGMENT_RE = /^#[a-zA-Z0-9_-]+$/;
const LOCAL_URL_FUNC_RE = /^url\(\s*#[a-zA-Z0-9_-]+\s*\)$/i;

function getFullAttrName(attr) {
  return attr.prefix ? `${attr.prefix}:${attr.name}` : attr.name;
}

function hasOnlySafeLocalUrls(value) {
  const str = String(value || "");
  if (!/url\s*\(/i.test(str)) return true;
  const matches = str.match(/url\s*\([^)]*\)/gi);
  if (!matches) return false;
  return matches.every((m) => LOCAL_URL_FUNC_RE.test(m.trim()));
}

function sanitizeSvgStyleAttr(rawStyle) {
  const safeDecls = [];
  for (const part of String(rawStyle || "").split(";")) {
    const colon = part.indexOf(":");
    if (colon === -1) continue;
    const prop = part.slice(0, colon).trim().toLowerCase();
    const val = part.slice(colon + 1).trim();
    if (!prop || !val || !SAFE_SVG_STYLE_PROPS.has(prop)) continue;
    if (
      /[{}]|\/\*|@import|expression\s*\(|javascript:|vbscript:|data:/i.test(val)
    ) {
      continue;
    }
    if (!hasOnlySafeLocalUrls(val)) continue;
    safeDecls.push(`${prop}: ${val}`);
  }
  return safeDecls.join("; ");
}

function sanitizeSvgCssRule(rule) {
  if (rule.type === "Atrule") {
    if (
      rule.name.toLowerCase() !== "media" ||
      rule.prelude?.children?.first?.type !== "MediaQueryList" ||
      find(rule.prelude, (part) => part.type === "Raw") ||
      !rule.block
    ) {
      return false;
    }
    rule.block.children = rule.block.children.filter(sanitizeSvgCssRule);
    return !rule.block.children.isEmpty;
  }
  if (rule.type !== "Rule" || rule.prelude.type !== "SelectorList") {
    return false;
  }
  rule.block.children = rule.block.children.filter((declaration) => {
    if (
      declaration.type !== "Declaration" ||
      !SAFE_SVG_STYLE_PROPS.has(declaration.property.toLowerCase())
    ) {
      return false;
    }
    return !find(declaration.value, (part) => {
      if (part.type === "Raw") return true;
      if (part.type === "Url") return !LOCAL_FRAGMENT_RE.test(part.value);
      if (part.type === "Function") {
        return !/^(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color|color-mix|calc|min|max|clamp)$/i.test(
          part.name,
        );
      }
      return false;
    });
  });
  return !rule.block.children.isEmpty;
}

function sanitizeSvgStylesheet(node) {
  const type = node.attrs.find((attr) => getFullAttrName(attr) === "type");
  if (type && type.value.trim().toLowerCase() !== "text/css") return false;

  const css = node.childNodes
    .filter((child) => child.nodeName === "#text")
    .map((child) => child.value)
    .join("");
  const stylesheet = parseCss(css);
  stylesheet.children = stylesheet.children.filter(sanitizeSvgCssRule);
  const safeCss = generate(stylesheet);
  if (!safeCss) return false;
  node.attrs = node.attrs.filter((attr) => getFullAttrName(attr) === "media");
  node.childNodes = [{ nodeName: "#text", value: safeCss }];
  return true;
}

function sanitizeSvgNode(node, state) {
  if (!node?.tagName) return false;
  const lowerTag = node.tagName.toLowerCase();
  if (lowerTag === "style") {
    return (
      state.standalone &&
      node.namespaceURI === SVG_NS &&
      sanitizeSvgStylesheet(node)
    );
  }
  if (!ALLOWED_SVG_ELEMENTS.has(lowerTag)) return false;

  const cleanAttrs = [];
  for (const attr of node.attrs || []) {
    const fullName = getFullAttrName(attr);
    const lowerName = fullName.toLowerCase();
    if (
      lowerName.startsWith("on") ||
      lowerName === "xml:base" ||
      lowerName === "xlink:actuate"
    ) {
      continue;
    }
    if (lowerName === "xmlns" || lowerName.startsWith("xmlns:")) {
      // Root <svg> namespaces are normalized explicitly during serialization.
      continue;
    }
    if (lowerName === "href" || lowerName === "xlink:href") {
      const trimmed = String(attr.value || "").trim();
      if (!LOCAL_FRAGMENT_RE.test(trimmed)) continue;
      if (lowerName === "xlink:href") state.usesXlink = true;
      cleanAttrs.push({ ...attr, value: trimmed });
      continue;
    }
    if (lowerName === "style") {
      const safeStyle = sanitizeSvgStyleAttr(attr.value);
      if (safeStyle) {
        cleanAttrs.push({ ...attr, value: safeStyle });
      }
      continue;
    }
    if (!hasOnlySafeLocalUrls(attr.value)) {
      continue;
    }
    if (isDangerousUri(attr.value)) {
      continue;
    }
    cleanAttrs.push(attr);
  }
  node.attrs = cleanAttrs;

  const nextChildren = [];
  for (const child of node.childNodes || []) {
    if (child.nodeName === "#text") {
      nextChildren.push(child);
    } else if (child.tagName) {
      if (sanitizeSvgNode(child, state)) {
        nextChildren.push(child);
      }
    }
  }
  node.childNodes = nextChildren;
  return true;
}

function escapeXmlText(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeXmlAttr(str) {
  return escapeXmlText(str).replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function serializeSvgXmlNode(node, isRoot, usesXlink) {
  if (node.nodeName === "#text") {
    return escapeXmlText(node.value);
  }
  if (!node.tagName || !/^[a-zA-Z][a-zA-Z0-9:_-]*$/.test(node.tagName)) {
    return "";
  }
  const attrParts = [];
  if (isRoot) {
    attrParts.push(`xmlns="${SVG_NS}"`);
    if (usesXlink) {
      attrParts.push(`xmlns:xlink="${XLINK_NS}"`);
    }
  }
  for (const attr of node.attrs || []) {
    const fullName = getFullAttrName(attr);
    if (!/^[a-zA-Z][a-zA-Z0-9:_-]*$/.test(fullName)) continue;
    attrParts.push(`${fullName}="${escapeXmlAttr(attr.value)}"`);
  }
  const open =
    attrParts.length > 0
      ? `<${node.tagName} ${attrParts.join(" ")}>`
      : `<${node.tagName}>`;
  const inner = (node.childNodes || [])
    .map((child) => serializeSvgXmlNode(child, false, usesXlink))
    .join("");
  return `${open}${inner}</${node.tagName}>`;
}

/**
 * Parse and sanitize an SVG document using parse5's foreign-content parser
 * and re-serialize it as clean XML. Only standalone assets retain sanitized
 * stylesheets. All uses strip scripts, foreign objects, animation elements,
 * event handlers, external references, and unsafe inline styles.
 */
export function sanitizeSvgDocument(raw, { standalone = false } = {}) {
  if (!raw || typeof raw !== "string") return null;
  const frag = parseHtmlFragment(raw);
  const findSvg = (nodes) => {
    for (const node of nodes || []) {
      if (node.tagName && node.tagName.toLowerCase() === "svg") return node;
      const nested = findSvg(node.childNodes);
      if (nested) return nested;
    }
    return null;
  };
  const svgNode = findSvg(frag.childNodes);
  if (!svgNode) return null;

  const state = { usesXlink: false, standalone };
  sanitizeSvgNode(svgNode, state);
  return serializeSvgXmlNode(svgNode, true, state.usesXlink);
}

function sanitizeSrcset(rawSrcset) {
  const safeParts = [];
  for (const candidate of String(rawSrcset || "").split(",")) {
    const trimmed = candidate.trim();
    if (!trimmed) continue;
    const [url] = trimmed.split(/\s+/, 1);
    if (url && !isDangerousUri(url)) {
      safeParts.push(trimmed);
    }
  }
  return safeParts.join(", ");
}

function sanitizeHtmlChildList(nodes) {
  const kept = [];
  for (const node of nodes || []) {
    if (node.nodeName === "#comment") continue;
    if (node.nodeName === "#text" || node.nodeName === "#documentType") {
      kept.push(node);
      continue;
    }
    if (!node.tagName) continue;

    const lowerTag = node.tagName.toLowerCase();
    if (DANGEROUS_HTML_TAGS.has(lowerTag)) continue;

    // Embedded <svg> subtrees inside HTML use the strict SVG allowlist sanitizer.
    if (node.namespaceURI === SVG_NS || lowerTag === "svg") {
      const svgState = { usesXlink: false };
      if (sanitizeSvgNode(node, svgState)) {
        if (lowerTag === "svg") {
          node.attrs.unshift({
            name: "xmlns",
            value: SVG_NS,
            prefix: "",
            namespace: XMLNS_NS,
          });
          if (svgState.usesXlink) {
            node.attrs.push({
              name: "xlink",
              value: XLINK_NS,
              prefix: "xmlns",
              namespace: XMLNS_NS,
            });
          }
        }
        kept.push(node);
      }
      continue;
    }

    if (lowerTag === "meta") {
      const hasHttpEquiv = (node.attrs || []).some(
        (a) => getFullAttrName(a).toLowerCase() === "http-equiv",
      );
      if (hasHttpEquiv) continue;
    }

    if (lowerTag === "link") {
      const relAttr = (node.attrs || []).find(
        (a) => getFullAttrName(a).toLowerCase() === "rel",
      );
      const hrefAttr = (node.attrs || []).find(
        (a) => getFullAttrName(a).toLowerCase() === "href",
      );
      const relVal = String(relAttr?.value || "").toLowerCase();
      if (
        !/\b(stylesheet|preconnect|icon)\b/.test(relVal) ||
        (hrefAttr && isDangerousUri(hrefAttr.value))
      ) {
        continue;
      }
    }

    const cleanAttrs = [];
    for (const attr of node.attrs || []) {
      const fullName = getFullAttrName(attr);
      const lowerName = fullName.toLowerCase();
      if (
        lowerName.startsWith("on") ||
        lowerName === "srcdoc" ||
        lowerName === "formaction" ||
        lowerName === "ping" ||
        lowerName === "xlink:actuate"
      ) {
        continue;
      }
      if (lowerName === "srcset") {
        const safeSrcset = sanitizeSrcset(attr.value);
        if (safeSrcset) cleanAttrs.push({ ...attr, value: safeSrcset });
        continue;
      }
      if (HTML_URL_ATTRS.has(lowerName)) {
        if (isDangerousUri(attr.value)) {
          if (lowerName === "href") {
            cleanAttrs.push({ ...attr, value: "#" });
          }
          continue;
        }
        cleanAttrs.push(attr);
        continue;
      }
      if (lowerName === "style") {
        const safeStyle = sanitizeCssText(attr.value);
        if (safeStyle.trim()) {
          cleanAttrs.push({ ...attr, value: safeStyle });
        }
        continue;
      }
      cleanAttrs.push(attr);
    }
    node.attrs = cleanAttrs;

    if (lowerTag === "style") {
      for (const child of node.childNodes || []) {
        if (child.nodeName === "#text") {
          child.value = sanitizeCssText(child.value);
        }
      }
    } else {
      node.childNodes = sanitizeHtmlChildList(node.childNodes);
      if (node.content?.childNodes) {
        node.content.childNodes = sanitizeHtmlChildList(
          node.content.childNodes,
        );
      }
    }

    kept.push(node);
  }
  return kept;
}

/**
 * Sanitize an HTML example before writing it into `generated/assets/`.
 * Parses and re-serializes with parse5, strips active/executable elements,
 * inline event handlers, and dangerous URIs, and places a strict
 * `script-src 'none'` CSP meta tag first inside the real `<head>` so opening
 * the file directly on a static host cannot execute scripts.
 */
export function sanitizeHtmlExample(raw) {
  const doc = parseHtml(String(raw || ""));
  doc.childNodes = sanitizeHtmlChildList(doc.childNodes);

  let htmlEl = doc.childNodes.find(
    (n) => n.tagName && n.tagName.toLowerCase() === "html",
  );
  if (!htmlEl) {
    htmlEl = {
      nodeName: "html",
      tagName: "html",
      attrs: [],
      namespaceURI: HTML_NS,
      childNodes: [],
      parentNode: doc,
    };
    doc.childNodes.push(htmlEl);
  }

  let headEl = (htmlEl.childNodes || []).find(
    (n) => n.tagName && n.tagName.toLowerCase() === "head",
  );
  if (!headEl) {
    headEl = {
      nodeName: "head",
      tagName: "head",
      attrs: [],
      namespaceURI: HTML_NS,
      childNodes: [],
      parentNode: htmlEl,
    };
    htmlEl.childNodes.unshift(headEl);
  }

  const cspMeta = {
    nodeName: "meta",
    tagName: "meta",
    attrs: [
      { name: "http-equiv", value: "Content-Security-Policy" },
      { name: "content", value: HTML_EXAMPLE_CSP },
    ],
    namespaceURI: HTML_NS,
    childNodes: [],
    parentNode: headEl,
  };
  headEl.childNodes.unshift(cspMeta);

  const hasDoctype = doc.childNodes.some((n) => n.nodeName === "#documentType");
  if (!hasDoctype) {
    doc.childNodes.unshift({
      nodeName: "#documentType",
      name: "html",
      publicId: "",
      systemId: "",
      parentNode: doc,
    });
  }

  return serializeHtml(doc);
}

function writeSanitizedHtmlAsset(realPath, assetRelPath, generatedDir) {
  const { assetsRoot, target } = resolveAssetDestination(
    assetRelPath,
    generatedDir,
  );
  const raw = fs.readFileSync(realPath, "utf8");
  const sanitized = sanitizeHtmlExample(raw);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, sanitized, "utf8");
  const normalizedRel = path
    .relative(assetsRoot, target)
    .split(path.sep)
    .join("/");
  return {
    assetPath: `assets/${normalizedRel}`,
    sizeBytes: Buffer.byteLength(sanitized, "utf8"),
  };
}

function writeSanitizedSvgAsset(realPath, assetRelPath, generatedDir) {
  const { assetsRoot, target } = resolveAssetDestination(
    assetRelPath,
    generatedDir,
  );
  const raw = fs.readFileSync(realPath, "utf8");
  const sanitized =
    sanitizeSvgDocument(raw, { standalone: true }) ??
    `<svg xmlns="${SVG_NS}" viewBox="0 0 24 24"></svg>`;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, sanitized, "utf8");
  const normalizedRel = path
    .relative(assetsRoot, target)
    .split(path.sep)
    .join("/");
  return {
    assetPath: `assets/${normalizedRel}`,
    sizeBytes: Buffer.byteLength(sanitized, "utf8"),
  };
}

function humanizeFontStem(stem, proseHints) {
  const spaced = stem
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  // If prose mentions an exact case-insensitive match, prefer the prose spelling
  const normalizedSpaced = spaced.toLowerCase().replace(/\s+/g, " ");
  for (const hint of proseHints) {
    if (hint.toLowerCase().replace(/\s+/g, " ") === normalizedSpaced) {
      return hint;
    }
  }
  return spaced;
}

function extractFontProseHints(nodes) {
  const hints = [];
  for (const n of nodes) {
    if (!/font|type|token/i.test(n.id)) continue;
    const text = n.body || "";
    // Match Title Case multi-word phrases like "Runy Tunes Revisited NF"
    const matches = text.matchAll(
      /\b([A-Z][a-zA-Z0-9]+(?:\s+[A-Z][a-zA-Z0-9]+){1,4})\b/g,
    );
    for (const m of matches) {
      hints.push(m[1]);
    }
  }
  return hints;
}

function normalizeLogoPaint(value) {
  const paint = value.trim().toLowerCase();
  if (paint === "black") return "#000000";
  if (paint === "white") return "#ffffff";
  const rgb = paint.match(
    /^rgb\(\s*(\d{1,3})[, ]+\s*(\d{1,3})[, ]+\s*(\d{1,3})\s*\)$/,
  );
  if (rgb && rgb.slice(1).every((channel) => Number(channel) <= 255)) {
    return `#${rgb
      .slice(1)
      .map((channel) => Number(channel).toString(16).padStart(2, "0"))
      .join("")}`;
  }
  return normalizeHex(paint);
}

function inferSvgColorway(absPath, allowedRoot) {
  try {
    const realPath = resolveContainedRealFile(absPath, allowedRoot);
    if (!realPath) return { colorway: "unknown", previewGround: "light" };
    const svg = fs.readFileSync(realPath, "utf8");
    const paints = [
      ...Array.from(
        svg.matchAll(/\b(?:fill|stroke)\s*=\s*["']([^"']+)["']/gi),
        (m) => m[1],
      ),
      ...Array.from(
        svg.matchAll(/\b(?:fill|stroke)\s*:\s*([^;'"<>]+)/gi),
        (m) => m[1],
      ),
    ].filter((paint) => paint.trim().toLowerCase() !== "none");
    const colors = paints.map(normalizeLogoPaint);
    if (!colors.length || colors.some((color) => !color)) {
      return { colorway: "unknown", previewGround: "light" };
    }
    const solid = colors.every((color) => color === colors[0])
      ? colors[0]
      : null;
    const avgLum =
      colors.reduce((sum, color) => sum + relativeLuminance(color), 0) /
      colors.length;
    const light = avgLum >= 0.72;
    return {
      colorway: light ? "light" : "dark",
      previewGround: light ? "dark" : "light",
      inkLuminance: solid ? relativeLuminance(solid) : null,
    };
  } catch {
    return { colorway: "unknown", previewGround: "light" };
  }
}

function inferLogoPresentation(fileInfo, meta = {}, allowedRoot = null) {
  const combined =
    `${fileInfo.relPath} ${meta.variant || ""} ${meta.title || ""}`.toLowerCase();
  if (/white-on-black|on-black|on-dark|dark-bg/.test(combined)) {
    return { colorway: "light", previewGround: "dark" };
  }
  if (/black-on-white|on-white|on-light/.test(combined)) {
    return { colorway: "dark", previewGround: "light" };
  }
  if (
    /(?:^|[-_/])(white|inverse|light|knockout|reversed)(?:[-_/.]|$)/.test(
      combined,
    )
  ) {
    return { colorway: "light", previewGround: "dark" };
  }
  if (/(?:^|[-_/])(black|dark|oxblood|ink)(?:[-_/.]|$)/.test(combined)) {
    return { colorway: "dark", previewGround: "light" };
  }
  if (fileInfo.ext === ".svg" && allowedRoot) {
    return inferSvgColorway(fileInfo.absPath, allowedRoot);
  }
  return { colorway: "unknown", previewGround: "light" };
}

function decodeHtmlEntities(str) {
  const named = {
    "&mdash;": "—",
    "&ndash;": "–",
    "&amp;": "&",
    "&lt;": "<",
    "&gt;": ">",
    "&quot;": '"',
    "&apos;": "'",
    "&nbsp;": " ",
  };
  return String(str)
    .replace(
      /&(?:mdash|ndash|amp|lt|gt|quot|apos|nbsp);/gi,
      (m) => named[m.toLowerCase()] ?? m,
    )
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) =>
      String.fromCodePoint(parseInt(hex, 16)),
    );
}

function inferHtmlTitle(absPath, fallbackName, allowedRoot) {
  try {
    const realPath = resolveContainedRealFile(absPath, allowedRoot);
    if (!realPath) {
      return humanizeKey(
        path.basename(fallbackName, path.extname(fallbackName)),
      );
    }
    const html = fs.readFileSync(realPath, "utf8");
    const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    if (match?.[1].trim()) {
      return decodeHtmlEntities(match[1].replace(/\s+/g, " ").trim());
    }
  } catch {
    // ignore
  }
  return humanizeKey(path.basename(fallbackName, path.extname(fallbackName)));
}

function discoverAssetCacheManifests(allFiles, packageDir) {
  const entries = new Map();
  for (const f of allFiles) {
    if (f.name !== "manifest.yml" && f.name !== "manifest.yaml") continue;
    try {
      const realManifest = resolveContainedRealFile(f.absPath, packageDir);
      if (!realManifest) continue;
      const parsed = parseYaml(fs.readFileSync(realManifest, "utf8"));
      if (!parsed || !Array.isArray(parsed.assets)) continue;
      const manifestDir = path.dirname(realManifest);
      for (const item of parsed.assets) {
        const localFile = item.file || item.path || item.local_path;
        if (!localFile) continue;
        const abs = path.resolve(manifestDir, localFile);
        const realAsset = resolveContainedRealFile(abs, packageDir);
        if (!realAsset) continue;
        const relPath = path
          .relative(fs.realpathSync(packageDir), realAsset)
          .split(path.sep)
          .join("/");
        entries.set(relPath, {
          title:
            item.title ||
            item.name ||
            item.id ||
            humanizeKey(path.basename(localFile, path.extname(localFile))),
          kind: String(item.kind || item.role || "").toLowerCase(),
          role: String(item.role || "").toLowerCase(),
          variant: item.variant || item.colorway || "",
          note: item.note || item.usage || item.description || "",
          fromManifest: f.relPath,
        });
      }
    } catch {
      // ignore invalid manifests
    }
  }
  return entries;
}

function sanitizeInlineSvg(raw) {
  let s = sanitizeSvgDocument(raw);
  if (!s) return null;

  // Detect whether the icon uses stroke geometry and extract default stroke-width
  const hasStroke =
    /\bstroke\s*=\s*["'](?!none["'])[^"']+["']/i.test(s) ||
    /\bstroke-width\s*=/i.test(s);
  const swMatch = s.match(/\bstroke-width\s*=\s*["']([0-9.]+)(?:px)?["']/i);
  const defaultStrokeWidth = swMatch
    ? Number.parseFloat(swMatch[1]) || 1.75
    : hasStroke
      ? 1.75
      : null;

  // Normalize single-color solid hex fills/strokes to currentColor so theme ink & contrast work cleanly
  const colors = new Set();
  for (const m of s.matchAll(
    /\b(?:stroke|fill)\s*=\s*["'](#[0-9a-fA-F]{3,6}|black|white|rgb\([^)]+\))["']/gi,
  )) {
    colors.add(m[1].toLowerCase());
  }
  if (colors.size === 1) {
    const [onlyColor] = colors;
    const escaped = onlyColor.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    s = s.replace(
      new RegExp(`(\\b(?:stroke|fill)\\s*=\\s*["'])${escaped}(["'])`, "gi"),
      "$1currentColor$2",
    );
  }

  // Strip fixed width/height attributes on root <svg> (never matching stroke-width) so CSS controls size cleanly
  s = s.replace(/<svg\b([^>]*)>/i, (_, attrs) => {
    let cleanAttrs = attrs
      .replace(/(?:^|\s)(?:width|height)\s*=\s*["'][^"']*["']/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!/\bxmlns\s*=/i.test(cleanAttrs)) {
      cleanAttrs = `xmlns="http://www.w3.org/2000/svg" ${cleanAttrs}`.trim();
    }
    if (!/\bviewBox\s*=/i.test(cleanAttrs)) {
      cleanAttrs = `${cleanAttrs} viewBox="0 0 24 24"`.trim();
    }
    return `<svg ${cleanAttrs} aria-hidden="true" focusable="false">`;
  });

  return {
    svg: s,
    hasStroke,
    defaultStrokeWidth,
  };
}

function discoverIconConfig(allFiles, packageDir) {
  for (const f of allFiles) {
    if (f.ext !== ".json") continue;
    const lower = f.relFromMaterials.toLowerCase();
    if (!/(?:^|\/)icons\.json$/.test(lower)) continue;
    try {
      const realPath = resolveContainedRealFile(f.absPath, packageDir);
      if (!realPath) continue;
      const parsed = JSON.parse(fs.readFileSync(realPath, "utf8"));
      if (parsed && typeof parsed === "object") {
        return { ...parsed, sourcePath: f.relPath };
      }
    } catch {
      // ignore invalid json
    }
  }
  return null;
}

function inferIconCategory(relFromMaterials) {
  const parts = relFromMaterials.split("/").filter(Boolean);
  const idx = parts.findIndex((p) => /^(icons?|symbols?|glyphs?)$/i.test(p));
  if (idx >= 0 && parts.length - idx >= 3) {
    return humanizeKey(parts[idx + 1]);
  }
  return "All Icons";
}

export function discoverLocalFonts(
  packageDir,
  nodes = [],
  bundledMaterials = null,
) {
  const allFiles = bundledMaterials ?? discoverBundledMaterials(packageDir);
  const proseHints = extractFontProseHints(nodes);
  const byFamily = new Map();

  for (const f of allFiles) {
    const format = FONT_EXTS.get(f.ext);
    if (!format) continue;
    const stem = path.basename(f.name, f.ext);
    const family = humanizeFontStem(stem, proseHints);
    if (!byFamily.has(family)) {
      byFamily.set(family, {
        family,
        stem,
        files: [],
      });
    }
    byFamily.get(family).files.push({
      absPath: f.absPath,
      relPath: f.relPath,
      relFromMaterials: f.relFromMaterials,
      format,
      ext: f.ext,
    });
  }

  // Sort each family's files by format preference: woff2 -> woff -> truetype -> opentype
  const pref = { woff2: 0, woff: 1, truetype: 2, opentype: 3 };
  for (const entry of byFamily.values()) {
    entry.files.sort((a, b) => (pref[a.format] ?? 9) - (pref[b.format] ?? 9));
  }

  return [...byFamily.values()];
}

export function extractAssets({
  packageDir,
  generatedDir,
  nodes,
  localFonts,
  cssFontFaces = [],
  bundledMaterials = null,
}) {
  const allFiles = bundledMaterials ?? discoverBundledMaterials(packageDir);
  const manifestLogos = discoverAssetCacheManifests(allFiles, packageDir);
  const copiedMap = new Map(); // package relPath -> assetPath (`assets/...`)
  const copiedMetaMap = new Map(); // package relPath -> { assetPath, sizeBytes }

  function ensureCopied(absPath, relPath, allowedRoot = packageDir) {
    const realPath = resolveContainedRealFile(absPath, allowedRoot);
    if (!realPath) return null;
    const relFromMaterials = relPath.startsWith("materials/")
      ? relPath.slice("materials/".length)
      : relPath;
    if (copiedMetaMap.has(relPath)) {
      return copiedMetaMap.get(relPath);
    }
    const copied = copyAssetFile(realPath, relFromMaterials, generatedDir);
    copiedMap.set(relPath, copied.assetPath);
    copiedMetaMap.set(relPath, copied);
    return copied;
  }

  // 1. Copy local fonts + build @font-face rules
  const fonts = [];
  const generatedFontFaces = [];
  const cssDeclaredFamilies = new Set(
    cssFontFaces.map((f) => f.family.toLowerCase()).filter(Boolean),
  );

  for (const font of localFonts) {
    const copiedFiles = [];
    for (const file of font.files) {
      const copied = ensureCopied(file.absPath, file.relPath);
      if (!copied) continue;
      copiedFiles.push({
        sourcePath: file.relPath,
        assetPath: copied.assetPath,
        format: file.format,
        ext: file.ext,
        sizeBytes: copied.sizeBytes,
      });
    }
    if (copiedFiles.length === 0) continue;

    fonts.push({
      family: font.family,
      files: copiedFiles,
    });

    if (!cssDeclaredFamilies.has(font.family.toLowerCase())) {
      const srcParts = copiedFiles.map(
        (cf) => `url('./${cf.assetPath}') format('${cf.format}')`,
      );
      generatedFontFaces.push(
        `@font-face {\n  font-family: ${JSON.stringify(font.family)};\n  src: ${srcParts.join(",\n       ")};\n  font-weight: 400;\n  font-style: normal;\n  font-display: swap;\n}`,
      );
    }
  }

  // 2. Rewrite & copy fonts referenced in CSS token @font-face blocks
  const rewrittenCssFontFaces = [];
  for (const ff of cssFontFaces) {
    let rewritten = ff.rawBlock;
    for (const u of ff.urls) {
      const realFont = resolveContainedRealFile(
        u.resolvedAbs,
        u.allowedRoot || packageDir,
      );
      if (!realFont) continue;
      if (
        !FONT_EXTS.has(path.extname(realFont).toLowerCase()) ||
        !FONT_EXTS.has(path.extname(u.relFromPkg).toLowerCase())
      ) {
        continue;
      }
      const copied = ensureCopied(
        realFont,
        u.relFromPkg,
        u.allowedRoot || packageDir,
      );
      if (copied) {
        rewritten = rewritten.split(u.rawUrl).join(`./${copied.assetPath}`);
      }
    }
    rewrittenCssFontFaces.push(rewritten);
  }

  // 3. Collect icons (SVG files under icons/ or manifest kind: icon, plus optional icons.json metadata)
  const iconConfig = discoverIconConfig(allFiles, packageDir);
  const iconRawItems = [];
  const seenIconRel = new Set();

  for (const f of allFiles) {
    if (f.ext !== ".svg") continue;
    const manifestMeta = manifestLogos.get(f.relPath);
    const isManifestIcon =
      manifestMeta?.kind === "icon" || manifestMeta?.kind === "symbol";
    const inIconsDir =
      ICON_PATH_RE.test(f.relFromMaterials) &&
      !LOGO_PATH_RE.test(f.relFromMaterials);
    if (!isManifestIcon && !inIconsDir) continue;

    const realIconPath = resolveContainedRealFile(f.absPath, packageDir);
    if (!realIconPath) continue;
    const raw = fs.readFileSync(realIconPath, "utf8");
    const parsedSvg = sanitizeInlineSvg(raw);
    if (!parsedSvg) continue;

    seenIconRel.add(f.relPath);
    const copied = ensureCopied(f.absPath, f.relPath);
    if (!copied) continue;

    const stem = path.basename(f.name, f.ext);
    const isFilledVariant = /(?:[-_](?:filled|solid))$/i.test(stem);
    const baseStem = stem.replace(
      /(?:[-_](?:filled|solid|outline|regular))$/i,
      "",
    );

    iconRawItems.push({
      id: baseStem.replace(/[^a-zA-Z0-9]+/g, "-").toLowerCase(),
      stem,
      baseStem,
      isFilledVariant,
      name: manifestMeta?.title || humanizeKey(baseStem),
      filename: f.name,
      category: inferIconCategory(f.relFromMaterials),
      sourcePath: f.relPath,
      assetPath: copied.assetPath,
      sizeBytes: copied.sizeBytes,
      svg: parsedSvg.svg,
      hasStroke: parsedSvg.hasStroke,
      defaultStrokeWidth: parsedSvg.defaultStrokeWidth,
      note: manifestMeta?.note || "",
    });
  }

  // Pair outline + filled SVG variants by baseStem so Fill toggle can swap cleanly
  const iconByBase = new Map();
  for (const item of iconRawItems) {
    const key = `${item.category.toLowerCase()}::${item.baseStem.toLowerCase()}`;
    if (!iconByBase.has(key)) {
      iconByBase.set(key, {
        id: item.id,
        name: item.name,
        category: item.category,
        filename: item.filename,
        sourcePath: item.sourcePath,
        assetPath: item.assetPath,
        sizeBytes: item.sizeBytes,
        svg: item.isFilledVariant ? null : item.svg,
        filledSvg: item.isFilledVariant ? item.svg : null,
        hasStroke: item.hasStroke,
        defaultStrokeWidth: item.defaultStrokeWidth,
        note: item.note,
      });
    } else {
      const existing = iconByBase.get(key);
      if (item.isFilledVariant) {
        existing.filledSvg = item.svg;
      } else {
        existing.svg = item.svg;
        existing.filename = item.filename;
        existing.assetPath = item.assetPath;
        existing.sourcePath = item.sourcePath;
        existing.hasStroke = item.hasStroke;
        existing.defaultStrokeWidth = item.defaultStrokeWidth;
      }
    }
  }

  const svgIcons = [...iconByBase.values()].map((ic) => ({
    ...ic,
    svg: ic.svg || ic.filledSvg,
  }));

  // Optional variable-font glyph mode (e.g. Material Symbols or custom variable icon font declared in icons.json)
  const variableGlyphs =
    iconConfig?.mode === "variable-font" && Array.isArray(iconConfig.glyphs)
      ? iconConfig.glyphs
          .filter((g) => g && (g.glyph || g.ligature || g.name))
          .map((g, idx) => ({
            id: String(g.id || g.ligature || g.name || `icon-${idx}`)
              .replace(/[^a-zA-Z0-9]+/g, "-")
              .toLowerCase(),
            name:
              g.name ||
              humanizeKey(String(g.ligature || g.id || `Icon ${idx + 1}`)),
            category: g.category || "All Icons",
            glyph: String(g.glyph || g.ligature || ""),
          }))
      : [];

  const iconMode = variableGlyphs.length > 0 ? "variable-font" : "svg";
  const iconItems = iconMode === "variable-font" ? variableGlyphs : svgIcons;
  const anyStrokeSvg = svgIcons.some((ic) => ic.hasStroke);
  const anyFilledPair = svgIcons.some((ic) => Boolean(ic.filledSvg));
  const defaultSizes =
    Array.isArray(iconConfig?.sizes) && iconConfig.sizes.length > 0
      ? iconConfig.sizes.map(Number).filter((n) => Number.isFinite(n) && n > 0)
      : [16, 24, 32, 40, 48];

  const icons = {
    mode: iconMode,
    fontFamily: iconConfig?.fontFamily || null,
    note: iconConfig?.note || "",
    sizes: defaultSizes,
    axes: iconConfig?.axes || null,
    supports:
      iconMode === "variable-font"
        ? {
            weight: true,
            fill: true,
            grade: true,
            opticalSize: true,
          }
        : {
            weight: anyStrokeSvg,
            fill: anyFilledPair || anyStrokeSvg,
            grade: false,
            opticalSize: true,
            pairedFill: anyFilledPair,
          },
    items: iconItems,
  };

  // 4. Collect logos / marks
  const logos = [];
  const seenLogoRel = new Set();

  for (const f of allFiles) {
    if (!IMAGE_EXTS.has(f.ext)) continue;
    if (seenIconRel.has(f.relPath)) continue;
    const manifestMeta = manifestLogos.get(f.relPath);
    const inExamples = EXAMPLE_DIR_RE.test(f.relFromMaterials);
    const isLogo =
      (Boolean(manifestMeta) &&
        manifestMeta.kind !== "icon" &&
        manifestMeta.kind !== "symbol") ||
      (!inExamples &&
        (LOGO_PATH_RE.test(f.relFromMaterials) || LOGO_FILE_RE.test(f.name)));

    if (!isLogo) continue;
    seenLogoRel.add(f.relPath);

    const copied = ensureCopied(f.absPath, f.relPath);
    if (!copied) continue;

    const presentation = inferLogoPresentation(
      f,
      manifestMeta || {},
      packageDir,
    );
    const stem = path.basename(f.name, f.ext);

    logos.push({
      id: f.relFromMaterials.replace(/[^a-zA-Z0-9]+/g, "-").toLowerCase(),
      title: manifestMeta?.title || humanizeKey(stem),
      filename: f.name,
      format: f.ext.slice(1).toUpperCase(),
      sourcePath: f.relPath,
      assetPath: copied.assetPath,
      sizeBytes: copied.sizeBytes,
      colorway: presentation.colorway,
      previewGround: presentation.previewGround,
      ...(manifestMeta?.role && { role: manifestMeta.role }),
      ...(presentation.inkLuminance !== undefined && {
        inkLuminance: presentation.inkLuminance,
      }),
      note: manifestMeta?.note || "",
    });
  }

  // 4. Collect image examples & live HTML examples
  const imageExamples = [];
  const htmlExamples = [];

  // Also check materials explicitly referenced by exemplar/example/context nodes
  const referencedMaterialPaths = new Set();
  for (const n of nodes) {
    for (const m of n.materials || []) {
      if (m.locator && !/^[a-z]+:/i.test(m.locator)) {
        referencedMaterialPaths.add(m.locator.replace(/^\.\//, ""));
      }
    }
  }

  for (const f of allFiles) {
    if (seenLogoRel.has(f.relPath) || seenIconRel.has(f.relPath)) continue;

    if (HTML_EXTS.has(f.ext)) {
      const realHtmlPath = resolveContainedRealFile(f.absPath, packageDir);
      if (!realHtmlPath) continue;
      const relFromMaterials = f.relPath.startsWith("materials/")
        ? f.relPath.slice("materials/".length)
        : f.relPath;
      const copied = writeSanitizedHtmlAsset(
        realHtmlPath,
        relFromMaterials,
        generatedDir,
      );
      copiedMap.set(f.relPath, copied.assetPath);
      const stem = path.basename(f.name, f.ext);
      const dirMatch = stem
        .toLowerCase()
        .match(/\b(classic|night|dark|light)\b/);
      htmlExamples.push({
        id: f.relFromMaterials.replace(/[^a-zA-Z0-9]+/g, "-").toLowerCase(),
        type: "html",
        title: inferHtmlTitle(f.absPath, f.name, packageDir),
        filename: f.name,
        category: inferExampleCategory(f.relFromMaterials),
        directionHint: dirMatch ? dirMatch[1] : null,
        sourcePath: f.relPath,
        assetPath: copied.assetPath,
        sizeBytes: copied.sizeBytes,
      });
      continue;
    }

    if (EXAMPLE_IMAGE_EXTS.has(f.ext)) {
      const inExamples = EXAMPLE_DIR_RE.test(f.relFromMaterials);
      const isReferenced = referencedMaterialPaths.has(f.relPath);
      if (!inExamples && !isReferenced) continue;

      const copied = ensureCopied(f.absPath, f.relPath);
      if (!copied) continue;
      const stem = path.basename(f.name, f.ext);
      imageExamples.push({
        id: f.relFromMaterials.replace(/[^a-zA-Z0-9]+/g, "-").toLowerCase(),
        type: "image",
        title: humanizeKey(stem),
        filename: f.name,
        category: inferExampleCategory(f.relFromMaterials),
        format: f.ext.slice(1).toUpperCase(),
        sourcePath: f.relPath,
        assetPath: copied.assetPath,
        sizeBytes: copied.sizeBytes,
      });
    }
  }

  return {
    fonts,
    fontFaceCss: [...rewrittenCssFontFaces, ...generatedFontFaces],
    logos,
    icons,
    examples: {
      images: imageExamples,
      html: htmlExamples,
      total: imageExamples.length + htmlExamples.length,
    },
    copiedFiles: Object.fromEntries(copiedMap.entries()),
  };
}

function inferExampleCategory(relFromMaterials) {
  const parts = relFromMaterials.split("/").filter(Boolean);
  // e.g. examples/flash/nyc-flash.jpg -> 'Flash'
  // e.g. exemplars/email-classic.html -> 'Email'
  if (
    parts.length >= 3 &&
    /^(examples|captures|exemplars|gallery|samples|applications|ref)$/i.test(
      parts[0],
    )
  ) {
    return humanizeKey(parts[1]);
  }
  const file = parts[parts.length - 1] || "";
  if (/email/i.test(file)) return "Email";
  if (/deck|slide/i.test(file)) return "Deck";
  if (/social|post/i.test(file)) return "Social";
  if (/menu/i.test(file)) return "Menu";
  if (/web|landing|page/i.test(file)) return "Web";
  return "Applications";
}
