/*
 * ghost-site Editorial Starter Theme Renderer
 * Owned by human + AI (never overwritten by `ghost-site sync`).
 * Reads strictly from ../generated/brand-data.json and ../generated/assets/*.
 */

const GENERATED_BASE = "../generated";

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "className") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k === "dataset" && typeof v === "object") {
      for (const [dk, dv] of Object.entries(v)) {
        if (dv !== null && dv !== undefined) node.dataset[dk] = String(dv);
      }
    } else if (k.startsWith("on") && typeof v === "function") {
      node.addEventListener(k.slice(2).toLowerCase(), v);
    } else if (v === true) {
      node.setAttribute(k, "");
    } else {
      node.setAttribute(k, String(v));
    }
  }
  for (const child of Array.isArray(children) ? children : [children]) {
    if (child === null || child === undefined || child === false) continue;
    node.append(
      typeof child === "string" ? document.createTextNode(child) : child,
    );
  }
  return node;
}

function assetUrl(assetPath) {
  return `${GENERATED_BASE}/${String(assetPath).replace(/^\/+/, "")}`;
}

function formatBytes(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function slugId(prefix, raw) {
  return `${prefix}-${String(raw)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")}`;
}

/* ---------- Strict XSS-safe Markdown Renderer ---------- */

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isSafeUrl(url) {
  const trimmed = String(url ?? "").trim();
  if (!trimmed) return false;
  if (
    trimmed.startsWith("#") ||
    trimmed.startsWith("./") ||
    trimmed.startsWith("../")
  )
    return true;
  if (/^https:\/\//i.test(trimmed) || /^mailto:/i.test(trimmed)) return true;
  return false;
}

function renderInlineText(text) {
  let safe = escapeHtml(text);
  // Bold then italic
  safe = safe.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  safe = safe.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, "$1<em>$2</em>");
  return safe;
}

function parseMarkdownLink(str, start) {
  if (str[start] !== "[") return null;
  let j = start + 1;
  let bracketDepth = 0;
  let inCode = false;
  while (j < str.length) {
    const ch = str[j];
    if (ch === "`") {
      inCode = !inCode;
      j++;
      continue;
    }
    if (!inCode) {
      if (ch === "[") bracketDepth++;
      else if (ch === "]") {
        if (bracketDepth === 0) break;
        bracketDepth--;
      }
    }
    j++;
  }
  if (j >= str.length || str[j] !== "]" || str[j + 1] !== "(") return null;
  const label = str.slice(start + 1, j);
  if (!label) return null;

  let k = j + 2;
  let url = "";
  if (str[k] === "<") {
    const closeAngle = str.indexOf(">", k + 1);
    if (closeAngle === -1 || str[closeAngle + 1] !== ")") return null;
    url = str.slice(k + 1, closeAngle).trim();
    return { label, url, nextIndex: closeAngle + 2 };
  }

  let parenDepth = 0;
  while (k < str.length) {
    const ch = str[k];
    if (ch === "(") {
      parenDepth++;
    } else if (ch === ")") {
      if (parenDepth === 0) {
        url = str.slice(j + 2, k).trim();
        return url ? { label, url, nextIndex: k + 1 } : null;
      }
      parenDepth--;
    } else if (ch === "\n" || ch === "\r") {
      return null;
    }
    k++;
  }
  return null;
}

function renderInlineMarkdown(raw, { allowLinks = true } = {}) {
  const str = String(raw ?? "");
  let out = "";
  let buf = "";
  let pos = 0;

  const flushBuf = () => {
    if (!buf) return;
    out += renderInlineText(buf);
    buf = "";
  };

  while (pos < str.length) {
    if (str[pos] === "`") {
      const end = str.indexOf("`", pos + 1);
      if (end > pos + 1) {
        flushBuf();
        out += `<code>${escapeHtml(str.slice(pos + 1, end))}</code>`;
        pos = end + 1;
        continue;
      }
    }
    if (allowLinks && str[pos] === "[") {
      const link = parseMarkdownLink(str, pos);
      if (link) {
        flushBuf();
        const labelHtml = renderInlineMarkdown(link.label, {
          allowLinks: false,
        });
        if (!isSafeUrl(link.url)) {
          out += labelHtml;
        } else {
          const external = /^https:\/\//i.test(link.url)
            ? ' target="_blank" rel="noopener noreferrer"'
            : "";
          out += `<a href="${escapeHtml(link.url)}"${external}>${labelHtml}</a>`;
        }
        pos = link.nextIndex;
        continue;
      }
    }
    buf += str[pos];
    pos++;
  }
  flushBuf();
  return out;
}

const MD_FENCE_RE = /^\s*```/;
const MD_HEADING_RE = /^\s*(#{3,5})\s+(.*)$/;
const MD_QUOTE_RE = /^\s*>\s?/;
const MD_UL_RE = /^\s*[-*]\s+/;
const MD_OL_RE = /^\s*\d+\.\s+/;
const MD_HR_RE = /^\s*---+\s*$/;

function isMarkdownBlockStart(line) {
  return (
    MD_FENCE_RE.test(line) ||
    MD_HEADING_RE.test(line) ||
    MD_QUOTE_RE.test(line) ||
    MD_UL_RE.test(line) ||
    MD_OL_RE.test(line) ||
    MD_HR_RE.test(line)
  );
}

function renderMarkdownBlock(markdown) {
  const container = el("div", { className: "prose" });
  const lines = String(markdown ?? "")
    .replace(/\r\n/g, "\n")
    .split("\n");
  let i = 0;

  while (i < lines.length) {
    const loopStart = i;
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }

    // Fenced code block
    if (MD_FENCE_RE.test(line)) {
      const codeLines = [];
      i++;
      while (i < lines.length && !MD_FENCE_RE.test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++; // skip closing fence
      const pre = el("pre", {}, el("code", { text: codeLines.join("\n") }));
      container.append(pre);
      continue;
    }

    // Headings (### / #### / #####)
    const hMatch = line.match(MD_HEADING_RE);
    if (hMatch) {
      const tag = hMatch[1].length === 3 ? "h3" : "h4";
      const heading = el(tag);
      heading.innerHTML = renderInlineMarkdown(hMatch[2].trim());
      container.append(heading);
      i++;
      continue;
    }

    // Pipe table
    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])
    ) {
      const parseCells = (row) =>
        row
          .trim()
          .replace(/^\||\|$/g, "")
          .split("|")
          .map((c) => c.trim());
      const headers = parseCells(line);
      i += 2;
      const bodyRows = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
        bodyRows.push(parseCells(lines[i]));
        i++;
      }
      const thead = el(
        "thead",
        {},
        el(
          "tr",
          {},
          headers.map((h) => {
            const th = el("th");
            th.innerHTML = renderInlineMarkdown(h);
            return th;
          }),
        ),
      );
      const tbody = el(
        "tbody",
        {},
        bodyRows.map((row) =>
          el(
            "tr",
            {},
            row.map((cell) => {
              const td = el("td");
              td.innerHTML = renderInlineMarkdown(cell);
              return td;
            }),
          ),
        ),
      );
      container.append(
        el(
          "div",
          { className: "prose-table-wrap" },
          el("table", {}, [thead, tbody]),
        ),
      );
      continue;
    }

    // Blockquote
    if (MD_QUOTE_RE.test(line)) {
      const quoteLines = [];
      while (i < lines.length && MD_QUOTE_RE.test(lines[i])) {
        quoteLines.push(lines[i].replace(MD_QUOTE_RE, ""));
        i++;
      }
      const bq = el("blockquote");
      bq.innerHTML = renderInlineMarkdown(quoteLines.join(" "));
      container.append(bq);
      continue;
    }

    // Unordered list
    if (MD_UL_RE.test(line)) {
      const ul = el("ul");
      while (i < lines.length && MD_UL_RE.test(lines[i])) {
        let item = lines[i].replace(MD_UL_RE, "");
        i++;
        while (
          i < lines.length &&
          /^\s{2,}\S/.test(lines[i]) &&
          !MD_UL_RE.test(lines[i])
        ) {
          item += ` ${lines[i].trim()}`;
          i++;
        }
        const li = el("li");
        li.innerHTML = renderInlineMarkdown(item);
        ul.append(li);
      }
      container.append(ul);
      continue;
    }

    // Ordered list
    if (MD_OL_RE.test(line)) {
      const ol = el("ol");
      while (i < lines.length && MD_OL_RE.test(lines[i])) {
        let item = lines[i].replace(MD_OL_RE, "");
        i++;
        while (
          i < lines.length &&
          /^\s{2,}\S/.test(lines[i]) &&
          !MD_OL_RE.test(lines[i])
        ) {
          item += ` ${lines[i].trim()}`;
          i++;
        }
        const li = el("li");
        li.innerHTML = renderInlineMarkdown(item);
        ol.append(li);
      }
      container.append(ol);
      continue;
    }

    // Horizontal rule
    if (MD_HR_RE.test(line)) {
      i++;
      continue;
    }

    // Paragraph
    const paraLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !isMarkdownBlockStart(lines[i])
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    if (paraLines.length > 0) {
      const p = el("p");
      p.innerHTML = renderInlineMarkdown(paraLines.join(" "));
      container.append(p);
    } else if (i === loopStart) {
      // Defensive guarantee: every iteration must consume at least one line.
      const p = el("p");
      p.innerHTML = renderInlineMarkdown(lines[i].trim());
      container.append(p);
      i++;
    }
  }

  return container;
}

/* ---------- Google Fonts Loader ---------- */

function loadGoogleFonts(families) {
  if (!Array.isArray(families) || families.length === 0) return;
  const query = families
    .map((fam) => `family=${encodeURIComponent(fam)}:wght@400;500;600;700`)
    .join("&");
  const link = el("link", {
    rel: "stylesheet",
    href: `https://fonts.googleapis.com/css2?${query}&display=swap`,
  });
  document.head.append(link);
}

/* ---------- Clipboard Helper ---------- */

async function copyText(text, button, labelEl = button) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = el("textarea", { text });
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.append(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    const prev = labelEl.textContent;
    button.classList.add("is-copied");
    labelEl.textContent = "Copied";
    setTimeout(() => {
      button.classList.remove("is-copied");
      labelEl.textContent = prev;
    }, 1100);
  } catch {
    // clipboard unavailable
  }
}

function hexToRgb(hex) {
  const clean = String(hex || "")
    .trim()
    .replace(/^#/, "");
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return null;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return {
    display: `${r}/${g}/${b}`,
    css: `rgb(${r}, ${g}, ${b})`,
  };
}

/* ---------- Modal / Lightbox Controller ---------- */

function createModalController() {
  const dialog = document.getElementById("media-modal");
  const titleEl = document.getElementById("modal-title");
  const subEl = document.getElementById("modal-subtitle");
  const bodyEl = document.getElementById("modal-body");
  const prevBtn = document.getElementById("modal-prev");
  const nextBtn = document.getElementById("modal-next");
  const openRaw = document.getElementById("modal-open-raw");
  const closeBtn = document.getElementById("modal-close");

  let galleryItems = [];
  let currentIdx = -1;

  function renderGalleryItem(idx) {
    currentIdx = idx;
    const item = galleryItems[idx];
    if (!item) return;
    titleEl.textContent = item.title;
    subEl.textContent = `${item.category} · ${item.filename}`;
    openRaw.href = assetUrl(item.assetPath);
    openRaw.hidden = false;
    prevBtn.hidden = galleryItems.length <= 1;
    nextBtn.hidden = galleryItems.length <= 1;
    bodyEl.replaceChildren(
      el("img", {
        src: assetUrl(item.assetPath),
        alt: item.title,
      }),
    );
  }

  function openImage(items, startIdx) {
    galleryItems = items;
    renderGalleryItem(startIdx);
    if (!dialog.open) dialog.showModal();
  }

  function openHtml(example) {
    galleryItems = [];
    currentIdx = -1;
    titleEl.textContent = example.title;
    subEl.textContent = `${example.category} · ${example.filename}`;
    openRaw.href = assetUrl(example.assetPath);
    openRaw.hidden = false;
    prevBtn.hidden = true;
    nextBtn.hidden = true;
    bodyEl.replaceChildren(
      el("iframe", {
        src: assetUrl(example.assetPath),
        title: example.title,
        sandbox: "",
      }),
    );
    if (!dialog.open) dialog.showModal();
  }

  function openSource(node) {
    galleryItems = [];
    currentIdx = -1;
    titleEl.textContent = node.title;
    subEl.textContent = node.sourceFile || `${node.id}.md`;
    if (node.sourceUrl && isSafeUrl(node.sourceUrl)) {
      openRaw.href = node.sourceUrl;
      openRaw.hidden = false;
    } else {
      openRaw.hidden = true;
    }
    prevBtn.hidden = true;
    nextBtn.hidden = true;

    const copyBtn = el("button", {
      type: "button",
      className: "icon-action-btn",
      text: "Copy Markdown",
      onClick: (e) => copyText(node.rawMarkdown || "", e.currentTarget),
    });

    bodyEl.replaceChildren(
      el("div", { className: "source-modal-wrap" }, [
        el("div", { className: "source-modal-bar" }, [
          el("span", {
            className: "type-stack",
            text: node.sourceFile || `${node.id}.md`,
          }),
          copyBtn,
        ]),
        el("pre", { className: "source-modal-code" }, [
          el("code", { text: node.rawMarkdown || "" }),
        ]),
      ]),
    );
    if (!dialog.open) dialog.showModal();
  }

  function openOverview(overview, proseNodes) {
    galleryItems = [];
    currentIdx = -1;
    const coverNode = overview.nodes?.[0] || null;
    titleEl.textContent = overview.title;
    subEl.textContent = coverNode?.sourceFile || "Brand Overview";
    if (coverNode?.sourceUrl && isSafeUrl(coverNode.sourceUrl)) {
      openRaw.href = coverNode.sourceUrl;
      openRaw.hidden = false;
    } else {
      openRaw.hidden = true;
    }
    prevBtn.hidden = true;
    nextBtn.hidden = true;

    const wrap = el("div", { className: "overview-modal-body" });
    if (overview.tagline) {
      wrap.append(
        el("p", { className: "overview-modal-lead", text: overview.tagline }),
      );
    }
    if (overview.humanIntro) {
      wrap.append(
        el("div", { className: "hero-intro", text: overview.humanIntro }),
      );
    }
    for (const node of proseNodes) {
      wrap.append(node.cloneNode(true));
    }
    if (overview.fallbackNotes?.length > 0) {
      wrap.append(
        el("details", { className: "agent-disclosure" }, [
          el("summary", { text: "When guidance is missing" }),
          el(
            "div",
            { className: "agent-disclosure-body" },
            overview.fallbackNotes.map((f) => renderMarkdownBlock(f.body)),
          ),
        ]),
      );
    }

    bodyEl.replaceChildren(wrap);
    if (!dialog.open) dialog.showModal();
  }

  function close() {
    if (dialog.open) dialog.close();
    bodyEl.replaceChildren();
  }

  closeBtn.addEventListener("click", close);
  prevBtn.addEventListener("click", () => {
    if (galleryItems.length > 1) {
      renderGalleryItem(
        (currentIdx - 1 + galleryItems.length) % galleryItems.length,
      );
    }
  });
  nextBtn.addEventListener("click", () => {
    if (galleryItems.length > 1) {
      renderGalleryItem((currentIdx + 1) % galleryItems.length);
    }
  });
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) close();
  });
  document.addEventListener("keydown", (e) => {
    if (!dialog.open) return;
    if (e.key === "ArrowLeft" && galleryItems.length > 1) {
      renderGalleryItem(
        (currentIdx - 1 + galleryItems.length) % galleryItems.length,
      );
    } else if (e.key === "ArrowRight" && galleryItems.length > 1) {
      renderGalleryItem((currentIdx + 1) % galleryItems.length);
    }
  });

  return { openImage, openHtml, openSource, openOverview, close };
}

/* ---------- Section Builders ---------- */

function pickOverviewWordmark(logos) {
  if (!Array.isArray(logos) || logos.length === 0) return null;
  const wordmarkSvg = logos.find(
    (l) =>
      l.format === "SVG" &&
      l.previewGround === "light" &&
      /wordmark|logotype|logo-full|horizontal/i.test(
        `${l.title || ""} ${l.assetPath || ""}`,
      ),
  );
  if (wordmarkSvg) return wordmarkSvg;
  const anySvg = logos.find(
    (l) =>
      l.format === "SVG" &&
      l.previewGround === "light" &&
      !/crest|avatar|icon|emblem|figure|badge|mark/i.test(
        `${l.title || ""} ${l.assetPath || ""}`,
      ),
  );
  return anySvg || null;
}

function pickOverviewEmblem(logos) {
  if (!Array.isArray(logos) || logos.length === 0) return null;
  return (
    logos.find((l) =>
      /crest|emblem|avatar|mark|badge/i.test(
        `${l.title || ""} ${l.assetPath || ""}`,
      ),
    ) || logos[0]
  );
}

function pickOverviewPhotos(images, max = 2) {
  if (!Array.isArray(images) || images.length === 0) return [];
  const catPriority = (cat) => {
    const c = String(cat || "").toLowerCase();
    if (/work|editorial|photo|photography|hero|lifestyle|campaign/.test(c))
      return 0;
    if (/interior|storefront|space|environment|product/.test(c)) return 1;
    if (/flash|illustration|art|print|poster/.test(c)) return 2;
    return 3;
  };
  const ranked = [...images].sort(
    (a, b) => catPriority(a.category) - catPriority(b.category),
  );
  const picked = [];
  const seenCats = new Set();
  for (const img of ranked) {
    const catKey = String(img.category || "").toLowerCase();
    if (!seenCats.has(catKey)) {
      picked.push(img);
      seenCats.add(catKey);
      if (picked.length >= max) return picked;
    }
  }
  for (const img of ranked) {
    if (!picked.includes(img)) {
      picked.push(img);
      if (picked.length >= max) break;
    }
  }
  return picked;
}

function pickSignatureSwatches(direction, bgHex, max = 5) {
  if (!direction) return [];
  const all = (direction.groups || []).flatMap((g) => g.swatches || []);
  const unique = [];
  const seen = new Set();
  for (const sw of all) {
    const hex = String(sw.hex || "")
      .trim()
      .toLowerCase();
    if (!hex || seen.has(hex)) continue;
    seen.add(hex);
    unique.push(sw);
  }
  const bgNorm = String(bgHex || "")
    .trim()
    .toLowerCase();
  const pool =
    unique.length > 3 && bgNorm
      ? unique.filter(
          (sw) =>
            String(sw.hex || "")
              .trim()
              .toLowerCase() !== bgNorm,
        )
      : unique;

  const scoreSwatch = (sw) => {
    const role = `${sw.role || ""} ${sw.name || ""}`.toLowerCase();
    if (/action|accent|cta|brand|primary|editorial/.test(role)) return 0;
    if (/foreground|ink|black|espresso|dark|charcoal/.test(role)) return 1;
    if (/surface|linen|secondary|panel|stone|warm/.test(role)) return 2;
    if (/muted|grey|gray/.test(role)) return 3;
    if (/border|line|rule/.test(role)) return 4;
    return 2.5;
  };

  return [...pool]
    .sort((a, b) => scoreSwatch(a) - scoreSwatch(b))
    .slice(0, max);
}

function matchHtmlExampleForDirection(htmlExamples, dirId) {
  if (!Array.isArray(htmlExamples) || htmlExamples.length === 0) return null;
  if (!dirId) return htmlExamples[0];
  const key = String(dirId).toLowerCase();
  return (
    htmlExamples.find((ex) =>
      `${ex.title || ""} ${ex.filename || ""} ${ex.assetPath || ""}`
        .toLowerCase()
        .includes(key),
    ) || htmlExamples[0]
  );
}

function extractOverviewProseNodes(overview) {
  const nodes = [];
  let strippedLead = false;
  const normPlain = (s) =>
    String(s || "")
      .replace(/\*\*/g, "")
      .replace(/\s+/g, " ")
      .trim();
  const taglineNorm = normPlain(overview.tagline);

  for (const node of overview.nodes || []) {
    for (const sec of node.sections?.main || []) {
      let body = sec.body.trim();
      if (!strippedLead && !sec.heading && taglineNorm) {
        const paras = body.split(/\n\s*\n/);
        const firstPara = paras[0] || "";
        const firstNorm = normPlain(firstPara);
        if (firstNorm === taglineNorm) {
          paras.shift();
          body = paras.join("\n\n").trim();
          strippedLead = true;
        } else if (firstNorm.startsWith(taglineNorm)) {
          const sentEnd = firstPara.match(/^[^.!?]+[.!?](?:\*\*|\*|__|_)??\s*/);
          if (sentEnd && normPlain(sentEnd[0]) === taglineNorm) {
            paras[0] = firstPara
              .slice(sentEnd[0].length)
              .replace(/^(?:\*\*|\*)\s*/, "")
              .trim();
            body = paras.filter(Boolean).join("\n\n").trim();
            strippedLead = true;
          }
        }
      }
      if (sec.heading) {
        nodes.push(el("h3", { text: sec.heading }));
      }
      if (body) {
        nodes.push(renderMarkdownBlock(body));
      }
    }
  }
  return nodes;
}

function buildHomePrimaryQuadrant(data, modal, registerDirectionListener) {
  const { assets, tokens, overview } = data;
  const quad = el("div", { className: "home-quad home-quad--primary" });

  // Priority 1: Photography / applied visual imagery
  if (assets.examples?.images?.length > 0) {
    const photos = pickOverviewPhotos(assets.examples.images, 2);
    const frameGrid = el(
      "div",
      {
        className: `home-photo-stage ${photos.length === 1 ? "home-photo-stage--single" : "home-photo-stage--diptych"}`,
      },
      photos.map((img, i) => {
        const allIdx = assets.examples.images.findIndex((x) => x.id === img.id);
        return el(
          "button",
          {
            type: "button",
            className: `home-photo-tile ${i === 0 ? "home-photo-tile--lead" : "home-photo-tile--companion"}`,
            "aria-label": `Inspect ${img.title}`,
            onClick: () =>
              modal.openImage(assets.examples.images, Math.max(0, allIdx)),
          },
          [
            el("img", {
              src: assetUrl(img.assetPath),
              alt: img.title,
            }),
          ],
        );
      }),
    );

    quad.append(
      el("div", { className: "home-quad-head" }, [
        el("span", { className: "home-quad-label", text: "Imagery" }),
        el("a", {
          className: "home-quad-link",
          href: "#examples",
          text: "Applications →",
        }),
      ]),
      el("div", { className: "home-quad-stage" }, [frameGrid]),
    );
    return quad;
  }

  // Priority 2: Iconography matrix
  if (assets.icons?.items?.length >= 4) {
    const sampleCount =
      assets.icons.items.length >= 9
        ? 9
        : Math.min(8, assets.icons.items.length);
    const cols = sampleCount === 9 ? 3 : sampleCount >= 6 ? 3 : 2;
    const sample = assets.icons.items.slice(0, sampleCount);

    const grid = el(
      "a",
      {
        className: "home-icon-matrix",
        href: "#icons",
        style: `--home-icon-cols: ${cols}`,
        "aria-label": `Explore ${assets.icons.items.length} brand icons`,
      },
      sample.map((item) => {
        const cell = el("span", {
          className: "home-icon-cell",
          title: item.name,
        });
        if (item.svg) {
          const svgEl = parseSafeSvgElement(item.svg);
          if (svgEl) cell.append(svgEl);
        } else if (item.ligature) {
          cell.append(
            el("span", {
              className: "icon-glyph",
              text: item.ligature,
              "aria-hidden": "true",
            }),
          );
        }
        return cell;
      }),
    );

    quad.append(
      el("div", { className: "home-quad-head" }, [
        el("span", { className: "home-quad-label", text: "Iconography" }),
        el("a", {
          className: "home-quad-link",
          href: "#icons",
          text: `${assets.icons.items.length} icons →`,
        }),
      ]),
      el("div", { className: "home-quad-stage" }, [grid]),
    );
    return quad;
  }

  // Priority 3: Live HTML editorial exemplar (auto-syncs with active direction!)
  if (assets.examples?.html?.length > 0) {
    let activeExample = matchHtmlExampleForDirection(
      assets.examples.html,
      tokens.themeVars.defaultDirection,
    );
    const captionEl = el("span", {
      className: "home-exemplar-caption",
      text: activeExample.title,
    });
    const iframeEl = el("iframe", {
      className: "home-exemplar-iframe",
      src: assetUrl(activeExample.assetPath),
      title: activeExample.title,
      sandbox: "",
      tabindex: "-1",
      "aria-hidden": "true",
    });

    const viewport = el("div", { className: "home-exemplar-viewport" }, [
      iframeEl,
    ]);
    const trigger = el(
      "button",
      {
        type: "button",
        className: "home-exemplar-card",
        "aria-label": `Expand ${activeExample.title}`,
        onClick: () => modal.openHtml(activeExample),
      },
      [
        viewport,
        el("div", { className: "home-exemplar-foot" }, [
          captionEl,
          el("span", { className: "home-exemplar-action", text: "Inspect ↗" }),
        ]),
      ],
    );

    const syncScale = () => {
      const w = viewport.clientWidth;
      if (w > 0) {
        const scale = w / 640;
        iframeEl.style.transform = `scale(${scale})`;
      }
    };
    if ("ResizeObserver" in window) {
      new ResizeObserver(syncScale).observe(viewport);
    }
    requestAnimationFrame(syncScale);

    if (registerDirectionListener) {
      registerDirectionListener((dirId) => {
        const nextEx = matchHtmlExampleForDirection(
          assets.examples.html,
          dirId,
        );
        if (nextEx && nextEx.assetPath !== activeExample.assetPath) {
          activeExample = nextEx;
          iframeEl.src = assetUrl(nextEx.assetPath);
          iframeEl.title = nextEx.title;
          captionEl.textContent = nextEx.title;
          trigger.setAttribute("aria-label", `Expand ${nextEx.title}`);
        }
      });
    }

    quad.append(
      el("div", { className: "home-quad-head" }, [
        el("span", { className: "home-quad-label", text: "Specimen" }),
        el("a", {
          className: "home-quad-link",
          href: "#examples",
          text: "Applications →",
        }),
      ]),
      el("div", { className: "home-quad-stage" }, [trigger]),
    );
    return quad;
  }

  // Priority 4: Graphical typographic treatment (strictly from package fonts)
  const cleanFamilyName = (stack) =>
    String(stack || "")
      .split(",")[0]
      .replace(/^["']|["']$/g, "")
      .trim();

  const displayFont =
    tokens.typography.find((t) => t.role === "display") ||
    tokens.typography[0] ||
    null;
  const bodyFont =
    tokens.typography.find(
      (t) => t.role === "body" && t.family !== displayFont?.family,
    ) ||
    tokens.typography.find((t) => t.family !== displayFont?.family) ||
    null;

  const displayName = displayFont
    ? cleanFamilyName(displayFont.family)
    : overview.title;
  const bodyName = bodyFont ? cleanFamilyName(bodyFont.family) : null;

  const typePoster = el(
    "a",
    {
      className: "home-type-poster",
      href: tokens.typography.length > 0 ? "#typography" : "#overview",
    },
    [
      el("div", {
        className: "home-type-glyph",
        text: "Aa",
        "aria-hidden": "true",
      }),
      el("div", { className: "home-type-rule", "aria-hidden": "true" }),
      el("div", { className: "home-type-meta" }, [
        el("span", { className: "home-type-primary", text: displayName }),
        bodyName
          ? el("span", { className: "home-type-secondary", text: bodyName })
          : null,
      ]),
    ],
  );

  quad.append(
    el("div", { className: "home-quad-head" }, [
      el("span", { className: "home-quad-label", text: "Typography" }),
      tokens.typography.length > 0
        ? el("a", {
            className: "home-quad-link",
            href: "#typography",
            text: "Type →",
          })
        : null,
    ]),
    el("div", { className: "home-quad-stage home-quad-stage--type" }, [
      typePoster,
    ]),
  );
  return quad;
}

function buildHomeSecondaryQuadrant(data, registerDirectionListener) {
  const { tokens, chapters } = data;
  const quad = el("div", { className: "home-quad home-quad--secondary" });

  const hasSwatches = tokens.directions.some((d) => d.swatchCount > 0);
  if (!hasSwatches) {
    // Minimal fallback if a package declares zero swatches: quiet chapter links
    const links = chapters.slice(0, 4).map((g) =>
      el("a", {
        className: "home-chapter-pill",
        href: `#${slugId("kind", g.kind)}`,
        text: `${g.label} (${g.nodes.length}) →`,
      }),
    );
    quad.append(
      el("div", { className: "home-quad-head" }, [
        el("span", { className: "home-quad-label", text: "Guidelines" }),
      ]),
      el("div", { className: "home-quad-stage home-quad-stage--bottom" }, [
        el("div", { className: "home-chapter-pills" }, links),
      ]),
    );
    return quad;
  }

  const labelEl = el("span", { className: "home-quad-label", text: "Palette" });
  const chipsRow = el("div", { className: "home-palette-row" });
  const readoutEl = el("div", {
    className: "home-palette-readout",
    "aria-live": "polite",
  });

  function renderPaletteForDirection(dirId) {
    const dir =
      tokens.directions.find((d) => d.id === dirId) || tokens.directions[0];
    if (!dir) return;

    labelEl.textContent =
      tokens.directions.length > 1 ? `${dir.label} Palette` : "Palette";
    const bgHex =
      tokens.themeVars.directions?.[dir.id]?.["--brand-bg"] ||
      tokens.themeVars.root?.["--brand-bg"] ||
      "";
    const swatches = pickSignatureSwatches(dir, bgHex, 5);

    const defaultLabel = swatches[0]
      ? `${swatches[0].name} · ${swatches[0].hex.toUpperCase()}`
      : "";
    readoutEl.textContent = defaultLabel;

    chipsRow.replaceChildren(
      ...swatches.map((sw) => {
        const hexUpper = sw.hex.toUpperCase();
        const isVeryLight =
          sw.contrast?.onWhite !== undefined && sw.contrast.onWhite < 1.35;
        const tile = el("button", {
          type: "button",
          className: `home-color-chip ${isVeryLight ? "home-color-chip--light" : ""}`,
          style: `background-color: ${sw.hex};`,
          title: `${sw.name} (${hexUpper}) — click to copy`,
          "aria-label": `Copy ${sw.name} ${hexUpper}`,
          onClick: () => {
            copyText(hexUpper, tile, readoutEl);
            setTimeout(() => {
              if (readoutEl.textContent === "Copied") {
                readoutEl.textContent = `${sw.name} · ${hexUpper}`;
              }
            }, 1300);
          },
        });
        tile.addEventListener("mouseenter", () => {
          readoutEl.textContent = `${sw.name} · ${hexUpper}`;
        });
        tile.addEventListener("focus", () => {
          readoutEl.textContent = `${sw.name} · ${hexUpper}`;
        });
        return tile;
      }),
    );
  }

  renderPaletteForDirection(tokens.themeVars.defaultDirection);
  if (registerDirectionListener) {
    registerDirectionListener(renderPaletteForDirection);
  }

  quad.append(
    el("div", { className: "home-quad-head" }, [
      labelEl,
      el("a", { className: "home-quad-link", href: "#color", text: "Color →" }),
    ]),
    el("div", { className: "home-quad-stage home-quad-stage--bottom" }, [
      el("div", { className: "home-palette-anchor" }, [chipsRow, readoutEl]),
    ]),
  );
  return quad;
}

function buildOverviewSection(data, modal, registerDirectionListener) {
  const { overview, assets } = data;
  const coverNode = overview.nodes?.[0] || null;

  const wideWordmark = pickOverviewWordmark(assets.logos);
  const emblemLogo = !wideWordmark ? pickOverviewEmblem(assets.logos) : null;

  const lockupChildren = [];
  if (wideWordmark) {
    lockupChildren.push(
      el("h1", { className: "home-brand-heading home-brand-heading--logo" }, [
        el("img", {
          className: "home-wordmark",
          src: assetUrl(wideWordmark.assetPath),
          alt: overview.title,
        }),
        el("span", { className: "sr-only", text: overview.title }),
      ]),
    );
  } else {
    if (emblemLogo) {
      lockupChildren.push(
        el(
          "div",
          {
            className: "home-emblem-frame",
            dataset: {
              ground: emblemLogo.previewGround === "dark" ? "dark" : "light",
            },
          },
          [
            el("img", {
              className: "home-emblem-img",
              src: assetUrl(emblemLogo.assetPath),
              alt: emblemLogo.title,
            }),
          ],
        ),
      );
    }
    lockupChildren.push(
      el("h1", {
        className: "home-brand-heading home-brand-heading--type",
        text: overview.title,
      }),
    );
  }

  const lockupRow = el("div", { className: "home-lockup-row" }, [
    ...lockupChildren,
    coverNode ? createGhostSourceLink(coverNode, modal) : null,
  ]);

  const proseNodes = extractOverviewProseNodes(overview);
  const hasExtendedOverview =
    proseNodes.length > 0 ||
    Boolean(overview.humanIntro) ||
    overview.fallbackNotes?.length > 0;

  const posterBody = el("div", { className: "home-poster-body" }, [
    lockupRow,
    overview.tagline
      ? el("p", { className: "home-statement", text: overview.tagline })
      : null,
    hasExtendedOverview
      ? el("div", { className: "home-overview-actions" }, [
          el("button", {
            type: "button",
            className: "home-brief-btn",
            text: "Read brand overview →",
            onClick: () => modal.openOverview(overview, proseNodes),
          }),
        ])
      : null,
  ]);

  const leftPoster = el("div", { className: "home-poster" }, [posterBody]);

  const rightColumn = el("div", { className: "home-quadrants" }, [
    buildHomePrimaryQuadrant(data, modal, registerDirectionListener),
    buildHomeSecondaryQuadrant(data, registerDirectionListener),
  ]);

  const overviewAnchors = (overview.nodes || []).map((n) =>
    el("span", {
      id: slugId("node", n.id),
      className: "sr-only",
      "aria-hidden": "true",
    }),
  );

  return el(
    "section",
    { id: "overview", className: "guide-section home-section" },
    [...overviewAnchors, leftPoster, rightColumn],
  );
}

function buildLogosSection(logos) {
  const cards = logos.map((logo) => {
    const initialGround = logo.previewGround === "dark" ? "dark" : "light";
    const stage = el(
      "div",
      { className: "logo-stage", dataset: { ground: initialGround } },
      el("img", {
        src: assetUrl(logo.assetPath),
        alt: logo.title,
        loading: "lazy",
      }),
    );

    const groundButtons = ["light", "dark", "brand"].map((g) => {
      const btn = el("button", {
        type: "button",
        className: "ground-pill",
        "aria-pressed": g === initialGround ? "true" : "false",
        text: g[0].toUpperCase() + g.slice(1),
        onClick: () => {
          stage.dataset.ground = g;
          for (const sib of groundButtons) {
            sib.setAttribute("aria-pressed", sib === btn ? "true" : "false");
          }
        },
      });
      return btn;
    });

    return el("article", { className: "logo-card" }, [
      stage,
      el("div", { className: "logo-meta" }, [
        el("div", { className: "logo-title-row" }, [
          el("h3", { className: "logo-title", text: logo.title }),
          el("span", {
            className: "logo-format",
            text: `${logo.format} · ${formatBytes(logo.sizeBytes)}`,
          }),
        ]),
        logo.note ? el("p", { className: "logo-note", text: logo.note }) : null,
        el("div", { className: "logo-actions" }, [
          el(
            "div",
            {
              className: "ground-pills",
              role: "group",
              "aria-label": `Preview background for ${logo.title}`,
            },
            groundButtons,
          ),
          el("a", {
            className: "btn-outline",
            href: assetUrl(logo.assetPath),
            download: logo.filename,
            text: `Download ${logo.format}`,
          }),
        ]),
      ]),
    ]);
  });

  return el("section", { id: "logos", className: "guide-section" }, [
    el("div", { className: "section-header" }, [
      el("div", { className: "section-header-text" }, [
        el("h2", { className: "section-title", text: "Logos & Marks" }),
        el("p", {
          className: "section-lead",
          text: "Inspect official marks across light, dark, and brand surfaces and download production files.",
        }),
      ]),
    ]),
    el("div", { className: "logo-grid" }, cards),
  ]);
}

function buildColorSection(
  tokens,
  onSelectDirection,
  registerDirectionSwitcher,
) {
  const { directions, excludedColors } = tokens;
  const panels = new Map();

  const headerRight =
    directions.length > 1
      ? createDirectionSwitcherEl(
          directions,
          onSelectDirection,
          registerDirectionSwitcher,
        )
      : null;

  const panelsWrap = el("div");

  for (const dir of directions) {
    const panel = el("div", {
      dataset: { directionPanel: dir.id },
      hidden: dir.id !== tokens.themeVars.defaultDirection,
    });

    if (dir.groups.length === 0) {
      panel.append(
        el("p", {
          className: "section-lead",
          text: "No machine-readable color swatches defined in this package yet.",
        }),
      );
    } else {
      for (const group of dir.groups) {
        const swatches = group.swatches.map((sw) => {
          const hexUpper = sw.hex.toUpperCase();
          const rgb = hexToRgb(sw.hex);
          const bestOnWhite = sw.contrast.onWhite;
          const bestOnBlack = sw.contrast.onBlack;
          const topRatio = Math.max(bestOnWhite, bestOnBlack);
          const topGrade =
            bestOnWhite >= bestOnBlack
              ? sw.contrast.gradeOnWhite
              : sw.contrast.gradeOnBlack;

          const makeSpecRow = (label, displayValue, copyValue, titleText) => {
            const valEl = el("span", {
              className: "swatch-spec-value",
              text: displayValue,
            });
            return el(
              "button",
              {
                type: "button",
                className: "swatch-spec-row",
                title: titleText,
                onClick: (e) => copyText(copyValue, e.currentTarget, valEl),
              },
              [
                el("span", { className: "swatch-spec-key", text: label }),
                valEl,
              ],
            );
          };

          const specRows = [
            makeSpecRow("HEX", hexUpper, hexUpper, `Copy ${hexUpper}`),
            rgb
              ? makeSpecRow("RGB", rgb.display, rgb.css, `Copy ${rgb.css}`)
              : null,
            sw.token
              ? makeSpecRow(
                  "CSS",
                  sw.token,
                  `var(${sw.token})`,
                  `Copy var(${sw.token})`,
                )
              : null,
          ].filter(Boolean);

          const card = el("article", { className: "swatch-card" }, [
            el("div", { className: "swatch-top" }, [
              el("div", { className: "swatch-heading" }, [
                el("h4", { className: "swatch-name", text: sw.name }),
                sw.note
                  ? el("p", { className: "swatch-note", text: sw.note })
                  : null,
              ]),
              el("span", {
                className: "contrast-pill",
                text: `${topGrade} ${topRatio}:1`,
                title: `White ${bestOnWhite}:1 (${sw.contrast.gradeOnWhite}) · Black ${bestOnBlack}:1 (${sw.contrast.gradeOnBlack})`,
              }),
            ]),
            el("div", { className: "swatch-specs" }, specRows),
          ]);
          card.style.backgroundColor = sw.hex;
          card.style.color = sw.contrast.recommendedInk;
          return card;
        });

        panel.append(
          el("div", { className: "palette-group" }, [
            el("h3", { className: "palette-group-title", text: group.label }),
            el("div", { className: "swatch-grid" }, swatches),
          ]),
        );
      }
    }

    panels.set(dir.id, panel);
    panelsWrap.append(panel);
  }

  const section = el("section", { id: "color", className: "guide-section" }, [
    el("div", { className: "section-header" }, [
      el("div", { className: "section-header-text" }, [
        el("h2", { className: "section-title", text: "Color" }),
        el("p", {
          className: "section-lead",
          text:
            directions.length > 1
              ? "Switch palette directions to preview the entire guideline system live. Select any value row to copy."
              : "Select any HEX, RGB, or CSS token row to copy.",
        }),
      ]),
      headerRight,
    ]),
    panelsWrap,
  ]);

  if (excludedColors.length > 0) {
    section.append(
      el("div", { className: "excluded-block" }, [
        el("h3", { className: "excluded-title", text: "Do not use" }),
        el("p", {
          className: "excluded-note",
          text: "Retired or excluded platform-default colors explicitly refused by this brand.",
        }),
        el(
          "div",
          { className: "excluded-grid" },
          excludedColors.map((ex) => {
            const dot = el("span", {
              className: "excluded-dot",
              "aria-hidden": "true",
            });
            dot.style.backgroundColor = ex.hex;
            return el(
              "div",
              { className: "excluded-chip", title: ex.reason || ex.group },
              [
                dot,
                el("span", {
                  className: "excluded-hex",
                  text: ex.hex.toUpperCase(),
                }),
              ],
            );
          }),
        ),
      ]),
    );
  }

  return {
    section,
    showDirection(dirId) {
      for (const [id, panel] of panels.entries()) {
        panel.hidden = id !== dirId;
      }
    },
  };
}

function buildTypographySection(tokens, assets) {
  const localFontMap = new Map(
    (assets?.fonts || []).map((f) => [f.family.toLowerCase(), f]),
  );
  const googleFontSet = new Set(
    (tokens.googleFonts || []).map((g) => g.toLowerCase()),
  );

  // Deduplicate declared typefaces by primaryFamily so each typeface gets one clean spread
  const families = [];
  const seenFamily = new Map();
  for (const t of tokens.typography || []) {
    const key = (t.primaryFamily || t.family || "").toLowerCase();
    if (!key) continue;
    if (!seenFamily.has(key)) {
      const entry = {
        primaryFamily: t.primaryFamily || t.label,
        family: t.family,
        roles: new Set([t.role]),
        labels: new Set([t.label]),
        description: t.description || "",
      };
      seenFamily.set(key, entry);
      families.push(entry);
    } else {
      const existing = seenFamily.get(key);
      existing.roles.add(t.role);
      existing.labels.add(t.label);
    }
  }

  const specimenLines = [
    "Aa Bb Cc Dd Ee Ff Gg Hh Ii Jj Kk Ll",
    "Mm Nn Oo Pp Qq Rr Ss Tt Uu Vv",
    "Ww Xx Yy Zz Åå Ää Öö",
    "1 2 3 4 5 6 7 8 9 0 ! “ # % & @ ? * : . ,",
  ];

  const familyBlocks = families.map((fam) => {
    const localFont = localFontMap.get(fam.primaryFamily.toLowerCase());
    const isGoogle = googleFontSet.has(fam.primaryFamily.toLowerCase());
    // Single-weight bundled font (e.g. display TTF/OTF without a bold face): show one wide plate, never faux-bold
    const isSingleWeightLocal =
      Boolean(localFont) &&
      !localFont.files.some((f) => /bold|700|600/i.test(f.assetPath));

    const makePlate = (title, weight) => {
      const heading = el("h3", {
        className: "type-specimen-title",
        text: title,
      });
      heading.style.fontFamily = fam.family;
      heading.style.fontWeight = String(weight);

      const glyphBlock = el(
        "div",
        { className: "type-glyph-lines" },
        specimenLines.map((line) =>
          el("div", { className: "type-glyph-line", text: line }),
        ),
      );
      glyphBlock.style.fontFamily = fam.family;
      glyphBlock.style.fontWeight = String(weight);

      return el("article", { className: "type-specimen-card" }, [
        heading,
        glyphBlock,
      ]);
    };

    const plates = isSingleWeightLocal
      ? [makePlate(fam.primaryFamily, 400)]
      : [
          makePlate(`${fam.primaryFamily} Regular`, 400),
          makePlate(`${fam.primaryFamily} Bold`, 700),
        ];

    const roleSummary = [...fam.roles]
      .map((r) => r.charAt(0).toUpperCase() + r.slice(1))
      .join(" · ");

    let downloadBar = null;
    if (localFont && localFont.files.length > 0) {
      const primaryFile = localFont.files[0];
      downloadBar = el(
        "a",
        {
          className: "type-download-bar",
          href: assetUrl(primaryFile.assetPath),
          download: primaryFile.assetPath.split("/").pop(),
        },
        [
          el("span", { text: `Download ${fam.primaryFamily}` }),
          el("span", {
            className: "type-download-icon",
            text: "↓",
            "aria-hidden": "true",
          }),
        ],
      );
    } else if (isGoogle) {
      const gfSlug = fam.primaryFamily.trim().replace(/\s+/g, "+");
      downloadBar = el(
        "a",
        {
          className: "type-download-bar",
          href: `https://fonts.google.com/specimen/${gfSlug}`,
          target: "_blank",
          rel: "noopener noreferrer",
        },
        [
          el("span", { text: `Download ${fam.primaryFamily}` }),
          el("span", {
            className: "type-download-icon",
            text: "↓",
            "aria-hidden": "true",
          }),
        ],
      );
    }

    return el("div", { className: "type-family-group" }, [
      el("div", { className: "type-family-meta" }, [
        el("span", { className: "palette-group-title", text: roleSummary }),
        el("span", { className: "type-stack", text: fam.family }),
      ]),
      el(
        "div",
        {
          className: isSingleWeightLocal
            ? "type-spread is-single"
            : "type-spread",
        },
        plates,
      ),
      downloadBar,
    ]);
  });

  const children = [
    el("div", { className: "section-header" }, [
      el("div", { className: "section-header-text" }, [
        el("h2", { className: "section-title", text: "Typography" }),
        el("p", {
          className: "section-lead",
          text: "Typefaces, scales, and weights declared in this brand package.",
        }),
      ]),
    ]),
    el("div", { className: "type-families" }, familyBlocks),
  ];

  // Type Scale Table — strictly rendered ONLY when declared in the package
  const typeScale = tokens.typeScale || [];
  if (typeScale.length > 0) {
    const scaleRows = typeScale.map((row) => {
      const sampleText = row.label.replace(/^--+/, "").replace(/[-_]+/g, " ");
      const sampleLabel =
        sampleText.charAt(0).toUpperCase() + sampleText.slice(1);
      const exampleEl = el("span", {
        className: "type-scale-example",
        text: sampleLabel,
      });

      if (row.family) {
        exampleEl.style.fontFamily = row.family;
      } else if (row.role === "display") {
        exampleEl.style.fontFamily = "var(--brand-font-display)";
      } else if (row.role === "mono") {
        exampleEl.style.fontFamily = "var(--brand-font-mono)";
      } else {
        exampleEl.style.fontFamily = "var(--brand-font-body)";
      }

      if (row.previewPx) {
        const clamped = Math.max(11, Math.min(40, row.previewPx));
        exampleEl.style.fontSize = `${clamped}px`;
      }
      if (row.weight) exampleEl.style.fontWeight = String(row.weight);
      if (row.textTransform)
        exampleEl.style.textTransform = String(row.textTransform);

      const keyCell = row.token
        ? el("button", {
            type: "button",
            className: "type-table-token",
            text: row.token,
            title: `Copy var(${row.token})`,
            onClick: (e) => copyText(`var(${row.token})`, e.currentTarget),
          })
        : el("span", { className: "type-table-label", text: row.label });

      return el("div", { className: "type-table-row" }, [
        el("div", { className: "type-table-cell" }, [keyCell]),
        el("div", {
          className: "type-table-cell type-table-value",
          text: row.value,
        }),
        el("div", { className: "type-table-cell" }, [exampleEl]),
      ]);
    });

    children.push(
      el("div", { className: "type-table-block" }, [
        el("h3", { className: "palette-group-title", text: "Type Scale" }),
        el("div", { className: "type-table" }, [
          el("div", { className: "type-table-head" }, [
            el("span", { text: "Type" }),
            el("span", { text: "Value" }),
            el("span", { text: "Example" }),
          ]),
          ...scaleRows,
        ]),
      ]),
    );
  }

  // Weight Ramp Table — strictly rendered ONLY when declared in the package
  const typeWeights = tokens.typeWeights || [];
  if (typeWeights.length > 0) {
    const primaryBody =
      (tokens.typography || []).find((t) => t.role === "body") ||
      (tokens.typography || [])[0];
    const weightRows = typeWeights.map((w) => {
      const exampleEl = el("span", {
        className: "type-weight-example",
        text: "The quick brown fox jumps over the lazy dog",
      });
      if (primaryBody?.family) exampleEl.style.fontFamily = primaryBody.family;
      exampleEl.style.fontWeight = String(w.value);

      const tokenBtn = el("button", {
        type: "button",
        className: "type-table-token",
        text: w.token || w.label,
        title: `Copy var(${w.token || w.label})`,
        onClick: (e) => copyText(`var(${w.token || w.label})`, e.currentTarget),
      });

      return el("div", { className: "type-table-row" }, [
        el("div", { className: "type-table-cell" }, [tokenBtn]),
        el("div", {
          className: "type-table-cell type-table-value",
          text: String(w.value),
        }),
        el("div", { className: "type-table-cell" }, [exampleEl]),
      ]);
    });

    children.push(
      el("div", { className: "type-table-block" }, [
        el("h3", { className: "palette-group-title", text: "Weights" }),
        el("div", { className: "type-table" }, [
          el("div", { className: "type-table-head" }, [
            el("span", { text: "Token" }),
            el("span", { text: "Value" }),
            el("span", { text: "Example" }),
          ]),
          ...weightRows,
        ]),
      ]),
    );
  }

  // Primary CTA control specimen when declared in tokens
  if (tokens.controls?.cta) {
    const cta = tokens.controls.cta;
    const demoBtn = el("span", {
      className: "cta-demo-btn",
      text: "Primary Action",
    });
    if (cta.textTransform) demoBtn.style.textTransform = cta.textTransform;
    if (cta.letterSpacing !== null && cta.letterSpacing !== undefined) {
      demoBtn.style.letterSpacing = String(cta.letterSpacing);
    }
    const specSummary = [
      cta.borderRadius ? `radius: ${cta.borderRadius}` : null,
      cta.fontWeight ? `weight: ${cta.fontWeight}` : null,
      cta.fontSize ? `size: ${cta.fontSize}` : null,
      cta.textTransform ? `case: ${cta.textTransform}` : null,
    ]
      .filter(Boolean)
      .join(" · ");

    children.push(
      el("div", { className: "cta-specimen-card" }, [
        el("div", {}, [
          el("h3", {
            className: "type-role-title",
            text: "Primary Control Treatment",
          }),
          specSummary
            ? el("p", { className: "swatch-contrast-meta", text: specSummary })
            : null,
          cta.note ? el("p", { className: "logo-note", text: cta.note }) : null,
        ]),
        demoBtn,
      ]),
    );
  }

  return el(
    "section",
    { id: "typography", className: "guide-section" },
    children,
  );
}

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

function hasOnlyLocalSvgUrls(value) {
  const str = String(value || "");
  if (!/url\s*\(/i.test(str)) return true;
  const matches = str.match(/url\s*\([^)]*\)/gi);
  if (!matches) return false;
  return matches.every((m) => /^url\(\s*#[a-zA-Z0-9_-]+\s*\)$/i.test(m.trim()));
}

function sanitizeSvgStyleValue(rawStyle) {
  const safe = [];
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
    if (!hasOnlyLocalSvgUrls(val)) continue;
    safe.push(`${prop}: ${val}`);
  }
  return safe.join("; ");
}

function parseSafeSvgElement(svgMarkup) {
  if (!svgMarkup) return null;
  try {
    const normalized = /\bxmlns\s*=/i.test(svgMarkup)
      ? svgMarkup
      : svgMarkup.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
    const parser = new DOMParser();
    const doc = parser.parseFromString(normalized, "image/svg+xml");
    const svg = doc.documentElement;
    if (!svg || svg.nodeName.toLowerCase() !== "svg") return null;

    // Enforce strict SVG element allowlist (strips <script>, <style>, <foreignObject>, SMIL, etc.)
    for (const node of [...svg.querySelectorAll("*")]) {
      if (!ALLOWED_SVG_ELEMENTS.has(node.tagName.toLowerCase())) {
        node.remove();
      }
    }
    const drawableCount = svg.querySelectorAll(
      "path, circle, rect, ellipse, polygon, line, polyline",
    ).length;
    for (const node of [svg, ...svg.querySelectorAll("*")]) {
      for (const attr of [...node.attributes]) {
        const lowerName = attr.name.toLowerCase();
        if (
          /^on/i.test(lowerName) ||
          lowerName === "xml:base" ||
          lowerName === "xlink:actuate"
        ) {
          node.removeAttribute(attr.name);
          continue;
        }
        if (lowerName === "href" || lowerName === "xlink:href") {
          if (!/^#[a-zA-Z0-9_-]+$/.test(attr.value.trim())) {
            node.removeAttribute(attr.name);
          }
          continue;
        }
        if (lowerName === "style") {
          const safeStyle = sanitizeSvgStyleValue(attr.value);
          if (safeStyle) node.setAttribute(attr.name, safeStyle);
          else node.removeAttribute(attr.name);
          continue;
        }
        if (!hasOnlyLocalSvgUrls(attr.value)) {
          node.removeAttribute(attr.name);
        }
      }
      // Mark closed hollow shapes as fillable for live Fill scrubbing
      const tag = node.tagName.toLowerCase();
      const fillVal = (node.getAttribute("fill") || "").trim().toLowerCase();
      const isClosedShape =
        tag === "circle" ||
        tag === "rect" ||
        tag === "ellipse" ||
        tag === "polygon" ||
        (tag === "path" &&
          /z\s*$/i.test((node.getAttribute("d") || "").trim()));
      if (
        isClosedShape &&
        (fillVal === "none" || fillVal === "" || fillVal === "transparent")
      ) {
        node.setAttribute(
          "data-icon-fillable",
          drawableCount > 1 ? "soft" : "solid",
        );
      }
    }
    return document.importNode(svg, true);
  } catch {
    return null;
  }
}

function buildIconsSection(icons) {
  const isVariableFont = icons.mode === "variable-font";
  const items = icons.items || [];
  let activeIndex = 0;

  // Axis state (matches Material Symbols axes in variable-font mode and geometric equivalents in SVG mode)
  const state = {
    weight: 400,
    fill: 0,
    grade: 0,
    opticalSize: icons.sizes?.includes(40)
      ? 40
      : icons.sizes?.[Math.min(2, (icons.sizes?.length || 1) - 1)] || 36,
  };

  const heroGraphicWrap = el("div", { className: "icon-hero-graphic" });
  const heroTitle = el("span", { className: "icon-hero-name" });
  const copySvgBtn = el("button", {
    type: "button",
    className: "icon-action-btn",
    text: isVariableFont ? "Copy glyph" : "Copy SVG",
  });
  const downloadLink = !isVariableFont
    ? el("a", {
        className: "icon-action-btn",
        text: "Download",
        download: "",
      })
    : null;

  const gridItems = [];
  const gridStage = el("div", { className: "icon-grid-stage" });
  const gridEl = el("div", { className: "icon-grid" });
  gridStage.append(gridEl);
  let renderedFilledVariant = state.fill >= 0.5;

  function renderIconGlyph(item, targetContainer, isHero) {
    targetContainer.replaceChildren();
    if (isVariableFont) {
      const span = el("span", {
        className: "icon-font-glyph",
        text: item.glyph,
      });
      if (icons.fontFamily) span.style.fontFamily = icons.fontFamily;
      targetContainer.append(span);
      return;
    }

    const useFilled = state.fill >= 0.5 && Boolean(item.filledSvg);
    const markup = useFilled ? item.filledSvg : item.svg;
    const svgEl = parseSafeSvgElement(markup);
    if (svgEl) {
      svgEl.classList.add(isHero ? "icon-svg-hero" : "icon-svg-grid");
      if (useFilled) svgEl.dataset.filledVariant = "true";
      targetContainer.append(svgEl);
    }
  }

  function applyAxes() {
    const strokeWidth = Number(
      (0.9 + ((state.weight - 100) / 600) * 1.85).toFixed(2),
    );
    const gridPx = Math.round(20 + ((state.opticalSize - 20) / 28) * 24);
    const heroScale = Number(
      (0.84 + ((state.opticalSize - 20) / 28) * 0.24).toFixed(3),
    );
    const variation = `'FILL' ${state.fill}, 'wght' ${state.weight}, 'GRAD' ${state.grade}, 'opsz' ${state.opticalSize}`;
    const nextFilledVariant = state.fill >= 0.5;

    const targets = [heroGraphicWrap, gridStage];
    for (const node of targets) {
      node.style.setProperty("--icon-stroke", String(strokeWidth));
      node.style.setProperty("--icon-fill", String(state.fill));
      node.style.setProperty("--icon-grid-size", `${gridPx}px`);
      node.style.setProperty("--icon-hero-scale", String(heroScale));
      node.style.setProperty("--icon-variation", variation);
      node.dataset.filled = nextFilledVariant ? "true" : "false";
    }

    // Re-render paired outline/filled SVG variants only when the selected variant changes
    if (
      !isVariableFont &&
      icons.supports?.pairedFill &&
      nextFilledVariant !== renderedFilledVariant
    ) {
      renderedFilledVariant = nextFilledVariant;
      renderIconGlyph(items[activeIndex], heroGraphicWrap, true);
      items.forEach((item, idx) => {
        if (item.filledSvg && gridItems[idx]) {
          renderIconGlyph(item, gridItems[idx].glyphBox, false);
        }
      });
    }
  }

  function selectIcon(idx) {
    activeIndex = idx;
    const item = items[idx];
    if (!item) return;
    heroTitle.textContent = item.name;
    renderIconGlyph(item, heroGraphicWrap, true);
    if (downloadLink && item.assetPath) {
      downloadLink.href = assetUrl(item.assetPath);
      downloadLink.download = item.filename || `${item.id}.svg`;
    }
    gridItems.forEach((entry, i) => {
      const isSelected = i === idx;
      entry.button.classList.toggle("is-active", isSelected);
      entry.button.setAttribute("aria-pressed", String(isSelected));
    });
    applyAxes();
  }

  copySvgBtn.addEventListener("click", () => {
    const item = items[activeIndex];
    if (!item) return;
    if (isVariableFont) {
      copyText(item.glyph || item.name, copySvgBtn);
    } else {
      const markup =
        state.fill >= 0.5 && item.filledSvg ? item.filledSvg : item.svg;
      copyText(markup || "", copySvgBtn);
    }
  });

  // Build Material-style pill scrubbers
  const sliderApis = [];
  let sweepTimer = null;
  let sweepBtn = null;

  function stopSweep() {
    if (sweepTimer) {
      clearInterval(sweepTimer);
      sweepTimer = null;
    }
    if (sweepBtn) {
      sweepBtn.setAttribute("aria-pressed", "false");
      sweepBtn.setAttribute("aria-label", "Play axis preview");
      sweepBtn.textContent = "▶";
    }
  }

  function createAxisRow({ key, label, min, max, step, initial, format }) {
    const input = el("input", {
      type: "range",
      className: "axis-range",
      min: String(min),
      max: String(max),
      step: String(step),
      value: String(initial),
      "aria-label": label,
    });
    const pill = el("span", {
      className: "axis-pill",
      text: format ? format(initial) : String(initial),
    });

    function syncVisual(val) {
      const pct = max === min ? 0 : (val - min) / (max - min);
      input.value = String(val);
      pill.textContent = format ? format(val) : String(val);
      pill.style.setProperty("--pct", String(pct));
    }

    input.addEventListener("input", () => {
      stopSweep();
      const v = Number(input.value);
      state[key] = v;
      syncVisual(v);
      applyAxes();
    });

    syncVisual(initial);

    const track = el("div", { className: "axis-track-wrap" }, [
      el("div", { className: "axis-track-line" }),
      pill,
      input,
    ]);

    const row = el("label", { className: "axis-row" }, [
      el("span", { className: "axis-label", text: label }),
      track,
    ]);

    sliderApis.push({ key, min, max, step, syncVisual });
    return row;
  }

  const axisRows = [];
  if (icons.supports?.weight) {
    axisRows.push(
      createAxisRow({
        key: "weight",
        label: "Weight",
        min: 100,
        max: 700,
        step: 50,
        initial: state.weight,
      }),
    );
  }
  if (icons.supports?.fill) {
    axisRows.push(
      createAxisRow({
        key: "fill",
        label: "Fill",
        min: 0,
        max: 1,
        step: isVariableFont ? 1 : 0.1,
        initial: state.fill,
        format: (v) => (v === 0 || v === 1 ? String(v) : v.toFixed(1)),
      }),
    );
  }
  if (icons.supports?.grade) {
    axisRows.push(
      createAxisRow({
        key: "grade",
        label: "Grade",
        min: -25,
        max: 200,
        step: 25,
        initial: state.grade,
      }),
    );
  }
  axisRows.push(
    createAxisRow({
      key: "opticalSize",
      label: "Optical size",
      min: 20,
      max: 48,
      step: 4,
      initial: state.opticalSize,
    }),
  );

  // Circular Play / Pause sweep button (matching reference bottom-right corner control)
  const prefersReducedMotion = window.matchMedia?.(
    "(prefers-reduced-motion: reduce)",
  ).matches;
  sweepBtn = el("button", {
    type: "button",
    className: "icon-sweep-btn",
    text: "▶",
    "aria-pressed": "false",
    "aria-label": "Play axis preview",
    title: "Animate icon axes",
  });

  let sweepStep = 0;
  const sweepKeyframes = [
    { weight: 200, fill: 0, opticalSize: 24 },
    { weight: 400, fill: 0, opticalSize: 40 },
    { weight: 650, fill: 0, opticalSize: 44 },
    { weight: 400, fill: 1, opticalSize: 40 },
    { weight: 250, fill: 1, opticalSize: 32 },
  ];

  sweepBtn.addEventListener("click", () => {
    if (sweepTimer) {
      stopSweep();
      return;
    }
    sweepBtn.setAttribute("aria-pressed", "true");
    sweepBtn.setAttribute("aria-label", "Pause axis preview");
    sweepBtn.textContent = "⏸";
    const advance = () => {
      const kf = sweepKeyframes[sweepStep % sweepKeyframes.length];
      sweepStep += 1;
      for (const api of sliderApis) {
        if (kf[api.key] !== undefined) {
          state[api.key] = kf[api.key];
          api.syncVisual(kf[api.key]);
        }
      }
      applyAxes();
    };
    advance();
    sweepTimer = setInterval(advance, prefersReducedMotion ? 2200 : 1200);
  });

  // Populate 4-column spacious icon grid
  items.forEach((item, idx) => {
    const glyphBox = el("div", { className: "icon-grid-glyph" });
    renderIconGlyph(item, glyphBox, false);

    const btn = el(
      "button",
      {
        type: "button",
        className: "icon-grid-cell",
        title: item.name,
        "aria-label": `Inspect ${item.name} icon`,
        "aria-pressed": idx === 0 ? "true" : "false",
        onClick: () => selectIcon(idx),
      },
      [glyphBox, el("span", { className: "icon-grid-name", text: item.name })],
    );
    gridItems.push({ button: btn, glyphBox });
    gridEl.append(btn);
  });

  selectIcon(0);

  const heroStage = el("div", { className: "icon-hero-stage" }, [
    el("div", { className: "icon-hero-bar" }, [
      heroTitle,
      el(
        "div",
        { className: "icon-hero-actions" },
        [copySvgBtn, downloadLink].filter(Boolean),
      ),
    ]),
    heroGraphicWrap,
    sweepBtn,
  ]);

  const scrubberCard = el("div", { className: "icon-scrubber-card" }, [
    el("div", { className: "icon-scrubber-controls" }, axisRows),
    heroStage,
  ]);

  const axesNames = [];
  if (icons.supports?.weight) axesNames.push("weight");
  if (icons.supports?.fill) axesNames.push("fill");
  if (icons.supports?.grade) axesNames.push("grade");
  axesNames.push("optical size");

  return el("section", { id: "icons", className: "guide-section" }, [
    el("div", { className: "section-header" }, [
      el("div", { className: "section-header-text" }, [
        el("h2", { className: "section-title", text: "Icons" }),
        el("p", {
          className: "section-lead",
          text:
            icons.note ||
            `Adjust ${axesNames.join(", ")} live across the specimen and full icon set. Select any icon below to inspect or copy.`,
        }),
      ]),
    ]),
    scrubberCard,
    el("p", {
      className: "icon-stage-caption",
      text: `All ${items.length} symbols shown live with the same ${axesNames.join(", ")}.`,
    }),
    gridStage,
  ]);
}

function buildContrastRows(contrasts) {
  return el(
    "div",
    { className: "contrast-table" },
    contrasts.map((c) => {
      const avoidP = el("p", { className: "contrast-text" });
      avoidP.innerHTML = renderInlineMarkdown(c.avoid);
      const replaceP = el("p", { className: "contrast-text" });
      replaceP.innerHTML = renderInlineMarkdown(c.replace);

      return el("div", { className: "contrast-row" }, [
        el("div", { className: "contrast-cell contrast-cell-avoid" }, [
          el("span", { className: "contrast-tag", text: "Avoid" }),
          c.label
            ? el("span", { className: "contrast-label", text: c.label })
            : null,
          avoidP,
        ]),
        el("div", { className: "contrast-cell" }, [
          el("span", { className: "contrast-tag", text: "Instead" }),
          replaceP,
        ]),
      ]);
    }),
  );
}

let clearActiveSearchFilter = null;

function isUnmodifiedPrimaryClick(event) {
  return (
    !event.defaultPrevented &&
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

function revealNodeTarget(nodeId) {
  const target = document.getElementById(slugId("node", nodeId));
  if (!target) return null;
  if (target.classList.contains("is-hidden-by-filter")) {
    clearActiveSearchFilter?.();
    target.classList.remove("is-hidden-by-filter");
  }
  target.classList.add("is-target-flash");
  setTimeout(() => target.classList.remove("is-target-flash"), 1600);
  return target;
}

function createGhostSourceLink(node, modal) {
  const fileLabel = node.sourceFile || `${node.id}.md`;
  const iconSvg = parseSafeSvgElement(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5.5 4.5L2 8l3.5 3.5"/><path d="M10.5 4.5L14 8l-3.5 3.5"/><path d="M9 3L7 13"/></svg>',
  );

  if (node.sourceUrl && isSafeUrl(node.sourceUrl)) {
    return el(
      "a",
      {
        className: "ghost-source-link",
        href: node.sourceUrl,
        target: "_blank",
        rel: "noopener noreferrer",
        title: `Open ${fileLabel} in Ghost`,
        "aria-label": `Open ${fileLabel} in Ghost`,
      },
      [iconSvg],
    );
  }

  return el(
    "button",
    {
      type: "button",
      className: "ghost-source-link",
      title: `View ${fileLabel} source`,
      "aria-label": `View ${fileLabel} source`,
      onClick: () => modal?.openSource(node),
    },
    [iconSvg],
  );
}

function buildNodeArticle(node, options = {}) {
  const { isAvoid = false, modal = null } = options;
  const articleId = slugId("node", node.id);

  const searchCorpus = [
    node.title,
    node.id,
    node.for,
    node.humanIntro || "",
    ...node.sections.main.map((s) => `${s.heading || ""} ${s.body}`),
    ...node.sections.donts.map((d) => d.text),
    ...node.contrasts.map((c) => `${c.label || ""} ${c.avoid} ${c.replace}`),
  ]
    .join(" ")
    .toLowerCase();

  const children = [
    el("div", { className: "chapter-head" }, [
      el("h3", { className: "chapter-title" }, [
        el("span", { text: node.title }),
        createGhostSourceLink(node, modal),
      ]),
      node.source === "universal"
        ? el("span", { className: "source-badge", text: "Universal" })
        : null,
    ]),
    node.for ? el("p", { className: "chapter-for", text: node.for }) : null,
    node.humanIntro
      ? el("div", { className: "hero-intro", text: node.humanIntro })
      : null,
  ];

  // Clickable `requires` and `requiredBy` chips
  if (node.requires.length > 0 || node.requiredBy.length > 0) {
    const bar = el("div", { className: "requires-bar" });
    if (node.requires.length > 0) {
      bar.append(
        el("span", { className: "requires-label", text: "Builds on:" }),
      );
      for (const req of node.requires) {
        bar.append(
          el("a", {
            className: "requires-chip",
            href: `#${slugId("node", req.id)}`,
            text: req.title,
            onClick: (e) => {
              if (!isUnmodifiedPrimaryClick(e)) return;
              revealNodeTarget(req.id);
            },
          }),
        );
      }
    }
    if (node.requiredBy.length > 0) {
      bar.append(el("span", { className: "requires-label", text: "Used by:" }));
      for (const ref of node.requiredBy) {
        bar.append(
          el("a", {
            className: "requires-chip",
            href: `#${slugId("node", ref.id)}`,
            text: ref.title,
            onClick: (e) => {
              if (!isUnmodifiedPrimaryClick(e)) return;
              revealNodeTarget(ref.id);
            },
          }),
        );
      }
    }
    children.push(bar);
  }

  // If this is an Avoid node with structured contrasts, show intro + contrast rows + remaining prose
  if (isAvoid && node.contrasts.length > 0) {
    const contrastSections = new Set(
      node.contrasts.map((c) => c.section).filter(Boolean),
    );
    for (const sec of node.sections.main) {
      if (sec.heading && contrastSections.has(sec.heading)) continue;
      if (!sec.heading && contrastSections.size === 0) continue;
      if (sec.heading) children.push(el("h4", { text: sec.heading }));
      if (sec.body) children.push(renderMarkdownBlock(sec.body));
    }
    children.push(buildContrastRows(node.contrasts));
  } else {
    for (const sec of node.sections.main) {
      if (sec.heading) {
        children.push(el("h4", { text: sec.heading }));
      }
      if (sec.body) {
        children.push(renderMarkdownBlock(sec.body));
      }
    }
  }

  // Structured Do / Don't cards
  if (node.sections.donts.length > 0) {
    const pairedDonts = node.sections.donts.filter((d) => d.pair);
    const plainDonts = node.sections.donts.filter((d) => !d.pair);

    if (pairedDonts.length > 0) {
      children.push(
        buildContrastRows(
          pairedDonts.map((d) => ({
            label: null,
            avoid: d.pair.avoid,
            replace: d.pair.replace,
          })),
        ),
      );
    }

    if (plainDonts.length > 0) {
      const dontList = el(
        "ul",
        { className: "rule-list" },
        plainDonts.map((d) => {
          const li = el("li");
          li.innerHTML = renderInlineMarkdown(d.text);
          return li;
        }),
      );
      children.push(
        el("div", { className: "rules-grid" }, [
          el("div", { className: "rule-box rule-box-dont" }, [
            el("h4", { className: "rule-box-title", text: "Avoid / Misuse" }),
            dontList,
          ]),
        ]),
      );
    }
  }

  // Linked local materials
  const localMats = node.materials.filter((m) => m.assetPath);
  if (localMats.length > 0) {
    children.push(
      el(
        "div",
        { className: "materials-row" },
        localMats.map((m) =>
          el("a", {
            className: "btn-outline",
            href: assetUrl(m.assetPath),
            target: "_blank",
            rel: "noopener noreferrer",
            text: m.locator.split("/").pop(),
            title: m.note || m.locator,
          }),
        ),
      ),
    );
  }

  // Collapsed Agent specs (Skeleton / Open / Check)
  if (node.sections.agentSpecs.length > 0) {
    const labels = node.sections.agentSpecs
      .map((s) => s.heading)
      .filter(Boolean)
      .join(", ");
    children.push(
      el("details", { className: "agent-disclosure" }, [
        el("summary", { text: `Agent specs (${labels || "details"})` }),
        el(
          "div",
          { className: "agent-disclosure-body" },
          node.sections.agentSpecs.flatMap((s) => [
            s.heading ? el("h4", { text: s.heading }) : null,
            renderMarkdownBlock(s.body),
          ]),
        ),
      ]),
    );
  }

  return el(
    "article",
    {
      id: articleId,
      className: "chapter-article",
      dataset: { filterable: "true", searchText: searchCorpus },
    },
    children,
  );
}

function buildChapterGroupSection(group, modal) {
  return el(
    "section",
    { id: slugId("kind", group.kind), className: "guide-section" },
    [
      el("div", { className: "section-header" }, [
        el("div", { className: "section-header-text" }, [
          el("h2", { className: "section-title", text: group.label }),
          group.description
            ? el("p", { className: "section-lead", text: group.description })
            : null,
          group.humanIntro
            ? el("div", { className: "hero-intro", text: group.humanIntro })
            : null,
        ]),
      ]),
      el(
        "div",
        { className: "chapter-list" },
        group.nodes.map((n) => buildNodeArticle(n, { modal })),
      ),
    ],
  );
}

function buildExamplesSection(examples, modal) {
  const { html, images } = examples;
  const allCats = [
    ...new Set([
      ...html.map((h) => h.category),
      ...images.map((i) => i.category),
    ]),
  ];
  let activeCat = "All";

  const htmlCards = [];
  const imageCards = [];

  const children = [
    el("div", { className: "section-header" }, [
      el("div", { className: "section-header-text" }, [
        el("h2", {
          className: "section-title",
          text: "Applications & Examples",
        }),
        el("p", {
          className: "section-lead",
          text:
            html.length > 0 && images.length > 0
              ? "Live HTML examples and photographic references showing the brand in real use."
              : html.length > 0
                ? "Live HTML examples rendered in isolated frames. Toggle width or expand to inspect full screen."
                : "Documentary photography and applied artifacts from this brand package. Select any image to enlarge.",
        }),
      ]),
    ]),
  ];

  // Category filter pills when > 1 category
  if (allCats.length > 1) {
    const pillButtons = ["All", ...allCats].map((cat) => {
      const btn = el("button", {
        type: "button",
        className: "filter-pill",
        "aria-pressed": cat === "All" ? "true" : "false",
        text: cat,
        onClick: () => {
          activeCat = cat;
          for (const b of pillButtons) {
            b.setAttribute("aria-pressed", b === btn ? "true" : "false");
          }
          for (const item of [...htmlCards, ...imageCards]) {
            const match = activeCat === "All" || item.category === activeCat;
            item.el.classList.toggle("is-hidden-by-filter", !match);
          }
        },
      });
      return btn;
    });
    children.push(
      el(
        "div",
        {
          className: "filter-pills",
          role: "group",
          "aria-label": "Filter examples by category",
        },
        pillButtons,
      ),
    );
  }

  // Live HTML examples
  if (html.length > 0) {
    const grid = el("div", { className: "html-examples-grid" });
    for (const ex of html) {
      const iframe = el("iframe", {
        className: "example-iframe",
        src: assetUrl(ex.assetPath),
        title: ex.title,
        sandbox: "",
        loading: "lazy",
      });

      const widthBtn = el("button", {
        type: "button",
        className: "btn-outline",
        text: "Mobile",
        onClick: () => {
          const isMobile = iframe.classList.toggle("is-mobile-width");
          widthBtn.textContent = isMobile ? "Desktop" : "Mobile";
        },
      });

      const expandBtn = el("button", {
        type: "button",
        className: "btn-outline",
        text: "Expand",
        onClick: () => modal.openHtml(ex),
      });

      const card = el("article", { className: "html-example-card" }, [
        el("div", { className: "html-example-bar" }, [
          el("h3", { className: "html-example-title", text: ex.title }),
          el("div", { className: "html-example-actions" }, [
            widthBtn,
            expandBtn,
          ]),
        ]),
        el("div", { className: "iframe-viewport" }, iframe),
      ]);
      htmlCards.push({ category: ex.category, el: card });
      grid.append(card);
    }
    children.push(grid);
  }

  // Image gallery
  if (images.length > 0) {
    const gallery = el("div", { className: "image-gallery" });
    images.forEach((img) => {
      const card = el(
        "button",
        {
          type: "button",
          className: "gallery-card",
          onClick: () => {
            const visible =
              activeCat === "All"
                ? images
                : images.filter((x) => x.category === activeCat);
            const visIdx = visible.findIndex((x) => x.id === img.id);
            modal.openImage(visible, Math.max(0, visIdx));
          },
        },
        [
          el("img", {
            className: "gallery-thumb",
            src: assetUrl(img.assetPath),
            alt: img.title,
            loading: "lazy",
          }),
          el("span", { className: "gallery-caption" }, [
            el("span", { className: "gallery-caption-title", text: img.title }),
            el("span", {
              className: "gallery-caption-cat",
              text: `${img.category} · ${img.format}`,
            }),
          ]),
        ],
      );
      imageCards.push({ category: img.category, el: card });
      gallery.append(card);
    });
    children.push(gallery);
  }

  return el(
    "section",
    { id: "examples", className: "guide-section" },
    children,
  );
}

function buildAvoidSection(avoid, modal) {
  return el("section", { id: "avoid", className: "guide-section" }, [
    el("div", { className: "section-header" }, [
      el("div", { className: "section-header-text" }, [
        el("h2", { className: "section-title", text: avoid.label }),
        el("p", { className: "section-lead", text: avoid.description }),
        avoid.humanIntro
          ? el("div", { className: "hero-intro", text: avoid.humanIntro })
          : null,
      ]),
    ]),
    el(
      "div",
      { className: "chapter-list" },
      avoid.nodes.map((n) => buildNodeArticle(n, { isAvoid: true, modal })),
    ),
  ]);
}

function buildStandardsSection(standards, modal) {
  return el("section", { id: "standards", className: "guide-section" }, [
    el("div", { className: "section-header" }, [
      el("div", { className: "section-header-text" }, [
        el("h2", { className: "section-title", text: standards.label }),
        el("p", { className: "section-lead", text: standards.description }),
        standards.humanIntro
          ? el("div", { className: "hero-intro", text: standards.humanIntro })
          : null,
      ]),
    ]),
    el(
      "div",
      { className: "chapter-list" },
      standards.nodes.map((n) => buildNodeArticle(n, { modal })),
    ),
  ]);
}

/* ---------- Direction Switcher Helper ---------- */

function createDirectionSwitcherEl(directions, onSelect, register) {
  const buttons = new Map();
  const wrap = el(
    "div",
    {
      className: "direction-switcher",
      role: "group",
      "aria-label": "Palette direction",
    },
    directions.map((dir) => {
      const btn = el("button", {
        type: "button",
        className: "direction-btn",
        text: dir.label,
        "aria-pressed": "false",
        onClick: () => onSelect(dir.id),
      });
      buttons.set(dir.id, btn);
      return btn;
    }),
  );
  register((activeId) => {
    for (const [id, btn] of buttons.entries()) {
      btn.setAttribute("aria-pressed", id === activeId ? "true" : "false");
    }
  });
  return wrap;
}

/* ---------- Boot ---------- */

async function boot() {
  const mainEl = document.getElementById("main-content");
  const navEl = document.getElementById("sidebar-nav");
  const sidebarTitleEl = document.getElementById("sidebar-title");
  const sidebarBrandEl = document.getElementById("sidebar-brand");
  const sidebarMetaEl = document.getElementById("sidebar-meta");
  const sidebarFootEl = document.getElementById("sidebar-foot");
  const sidebarDirectionsSlot = document.getElementById("sidebar-directions");
  const mobileTitleEl = document.getElementById("mobile-brand-title");
  const mobileDirSlot = document.getElementById("mobile-direction-slot");
  const searchInput = document.getElementById("guide-search");

  let data;
  try {
    const res = await fetch(`${GENERATED_BASE}/brand-data.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    data = await res.json();
  } catch (err) {
    mainEl.replaceChildren(
      el(
        "div",
        { className: "loading-state" },
        `Failed to load generated/brand-data.json: ${err.message}`,
      ),
    );
    return;
  }

  document.title = `${data.overview.title} — Brand Guidelines`;
  sidebarTitleEl.textContent = data.overview.title;
  mobileTitleEl.textContent = data.overview.title;

  // Prefer crisp SVG light-ground wordmark in sidebar when available
  const svgLogo = data.assets.logos.find(
    (l) => l.format === "SVG" && l.previewGround === "light",
  );
  if (svgLogo) {
    sidebarBrandEl.replaceChildren(
      el("img", {
        className: "sidebar-logo",
        src: assetUrl(svgLogo.assetPath),
        alt: data.overview.title,
      }),
    );
  }

  sidebarMetaEl.textContent = [
    data.packageMeta.id,
    data.packageMeta.version ? `v${data.packageMeta.version}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  sidebarFootEl.textContent = `Synced from .ghost/ · ${data.packageMeta.nodeCount} nodes`;

  // Load any referenced Google Fonts cleanly
  loadGoogleFonts(data.tokens.googleFonts);

  // Direction state management (for multi-direction packages, e.g. Classic / Night)
  const directionListeners = [];
  const registerDirectionListener = (fn) => directionListeners.push(fn);
  let colorSectionApi = null;

  function setDirection(dirId) {
    document.documentElement.dataset.direction = dirId;
    if (colorSectionApi) colorSectionApi.showDirection(dirId);
    for (const fn of directionListeners) fn(dirId);
  }

  if (data.tokens.directions.length > 1) {
    sidebarDirectionsSlot.hidden = false;
    sidebarDirectionsSlot.replaceWith(
      createDirectionSwitcherEl(
        data.tokens.directions,
        setDirection,
        registerDirectionListener,
      ),
    );
    mobileDirSlot.append(
      createDirectionSwitcherEl(
        data.tokens.directions,
        setDirection,
        registerDirectionListener,
      ),
    );
  }

  const modal = createModalController();

  // Build sections & sidebar navigation links
  const sections = [];
  const navGroups = {
    essentials: [],
    chapters: [],
    reference: [],
  };

  // 1. Overview
  sections.push(buildOverviewSection(data, modal, registerDirectionListener));
  navGroups.essentials.push({ id: "overview", label: "Overview" });

  // 2. Logos & Marks
  if (data.assets.logos.length > 0) {
    sections.push(buildLogosSection(data.assets.logos));
    navGroups.essentials.push({
      id: "logos",
      label: "Logos & Marks",
      count: data.assets.logos.length,
    });
  }

  // 3. Color
  const hasSwatches = data.tokens.directions.some((d) => d.swatchCount > 0);
  if (hasSwatches || data.tokens.excludedColors.length > 0) {
    colorSectionApi = buildColorSection(
      data.tokens,
      setDirection,
      registerDirectionListener,
    );
    sections.push(colorSectionApi.section);
    navGroups.essentials.push({ id: "color", label: "Color" });
  }

  // 4. Typography
  if (data.tokens.typography.length > 0) {
    sections.push(buildTypographySection(data.tokens, data.assets));
    navGroups.essentials.push({ id: "typography", label: "Typography" });
  }

  // 5. Icons
  if (data.assets.icons?.items?.length > 0) {
    sections.push(buildIconsSection(data.assets.icons));
    navGroups.essentials.push({
      id: "icons",
      label: "Icons",
      count: data.assets.icons.items.length,
    });
  }

  // 6. Chapters grouped by glossary kind
  for (const group of data.chapters) {
    sections.push(buildChapterGroupSection(group, modal));
    navGroups.chapters.push({
      id: slugId("kind", group.kind),
      label: group.label,
      count: group.nodes.length,
    });
  }

  // 7. Applications & Examples
  if (data.assets.examples.total > 0) {
    sections.push(buildExamplesSection(data.assets.examples, modal));
    navGroups.reference.push({
      id: "examples",
      label: "Applications",
      count: data.assets.examples.total,
    });
  }

  // 8. What to Avoid
  if (data.avoid.nodes.length > 0) {
    sections.push(buildAvoidSection(data.avoid, modal));
    navGroups.reference.push({
      id: "avoid",
      label: data.avoid.label,
      count: data.avoid.nodes.length,
    });
  }

  // 9. Standards (secondary tab/group)
  const hasStandards = data.standards.nodes.length > 0;
  if (hasStandards) {
    sections.push(buildStandardsSection(data.standards, modal));
  }

  // Render search banner + sections into <main>
  const searchBannerText = el("span");
  const searchBanner = el("div", { className: "search-banner", hidden: true }, [
    searchBannerText,
    el("button", {
      type: "button",
      className: "search-clear",
      text: "Clear filter",
      onClick: () => {
        searchInput.value = "";
        applySearch("");
        if (!sidebar.inert) searchInput.focus();
      },
    }),
  ]);
  mainEl.replaceChildren(searchBanner, ...sections);

  // Build Sidebar Navigation
  const navLinksBySectionId = new Map();
  const sidebar = document.getElementById("site-sidebar");
  const backdrop = document.getElementById("sidebar-backdrop");
  const navToggle = document.getElementById("nav-toggle");
  const mobileDrawerQuery = window.matchMedia?.("(max-width: 960px)") ?? null;

  function isMobileDrawer() {
    return Boolean(mobileDrawerQuery?.matches);
  }

  function syncDrawerState() {
    if (!isMobileDrawer()) {
      sidebar.classList.remove("is-open");
      backdrop.hidden = true;
      navToggle.setAttribute("aria-expanded", "false");
      sidebar.inert = false;
      return;
    }
    sidebar.inert = !sidebar.classList.contains("is-open");
  }

  function closeDrawer(options) {
    sidebar.classList.remove("is-open");
    backdrop.hidden = true;
    navToggle.setAttribute("aria-expanded", "false");
    syncDrawerState();
    if (options?.restoreFocus === true) {
      navToggle.focus();
    }
  }

  function openDrawer() {
    sidebar.inert = false;
    sidebar.classList.add("is-open");
    backdrop.hidden = false;
    navToggle.setAttribute("aria-expanded", "true");
  }

  syncDrawerState();
  mobileDrawerQuery?.addEventListener?.("change", syncDrawerState);

  navToggle.addEventListener("click", () => {
    if (sidebar.classList.contains("is-open")) closeDrawer();
    else openDrawer();
  });
  backdrop.addEventListener("click", () => closeDrawer());

  function addNavGroup(label, items) {
    if (items.length === 0) return;
    const groupEl = el("div", { className: "nav-group" }, [
      label ? el("p", { className: "nav-group-label", text: label }) : null,
      ...items.map((item) => {
        const link = el(
          "a",
          {
            className: "nav-link",
            href: `#${item.id}`,
            onClick: () => closeDrawer(),
          },
          [
            el("span", { text: item.label }),
            item.count !== undefined
              ? el("span", { className: "nav-count", text: String(item.count) })
              : null,
          ],
        );
        navLinksBySectionId.set(item.id, link);
        return link;
      }),
    ]);
    navEl.append(groupEl);
  }

  addNavGroup("Identity", navGroups.essentials);
  addNavGroup("Guidelines", navGroups.chapters);
  addNavGroup("Reference", navGroups.reference);
  if (hasStandards) {
    navEl.append(el("div", { className: "nav-divider" }));
    addNavGroup("Standards", [
      {
        id: "standards",
        label: data.standards.label,
        count: data.standards.nodes.length,
      },
    ]);
  }

  // Apply initial direction
  setDirection(data.tokens.themeVars.defaultDirection);

  // Live search filter across filterable articles
  const filterableArticles = [
    ...mainEl.querySelectorAll('[data-filterable="true"]'),
  ];
  function applySearch(rawQuery) {
    const q = rawQuery.trim().toLowerCase();
    if (!q) {
      searchBanner.hidden = true;
      for (const art of filterableArticles)
        art.classList.remove("is-hidden-by-filter");
      return;
    }
    const terms = q.split(/\s+/).filter(Boolean);
    let shown = 0;
    for (const art of filterableArticles) {
      const hay = art.dataset.searchText || "";
      const match = terms.every((t) => hay.includes(t));
      art.classList.toggle("is-hidden-by-filter", !match);
      if (match) shown++;
    }
    searchBannerText.textContent = `Showing ${shown} of ${filterableArticles.length} guideline sections matching “${rawQuery.trim()}”.`;
    searchBanner.hidden = false;
  }

  clearActiveSearchFilter = () => {
    searchInput.value = "";
    applySearch("");
  };

  window.addEventListener?.("hashchange", () => {
    const hashId = window.location?.hash?.slice(1);
    if (!hashId) return;
    const target = document.getElementById(hashId);
    if (target?.classList.contains("is-hidden-by-filter")) {
      clearActiveSearchFilter?.();
      target.classList.remove("is-hidden-by-filter");
    }
  });

  searchInput.addEventListener("input", () => applySearch(searchInput.value));
  document.addEventListener("keydown", (e) => {
    const active = document.activeElement;
    const isEditable =
      active?.tagName === "INPUT" ||
      active?.tagName === "TEXTAREA" ||
      active?.tagName === "SELECT" ||
      active?.isContentEditable;
    if (e.key === "/" && !isEditable) {
      e.preventDefault();
      if (isMobileDrawer() && !sidebar.classList.contains("is-open")) {
        openDrawer();
      }
      searchInput.focus();
    } else if (e.key === "Escape" && sidebar.classList.contains("is-open")) {
      closeDrawer({ restoreFocus: true });
    }
  });

  // Scrollspy for active sidebar highlight
  const allSections = [...mainEl.querySelectorAll("section.guide-section")];
  if ("IntersectionObserver" in window && allSections.length > 0) {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            for (const link of navLinksBySectionId.values())
              link.classList.remove("is-active");
            navLinksBySectionId
              .get(entry.target.id)
              ?.classList.add("is-active");
          }
        }
      },
      { rootMargin: "-18% 0px -70% 0px", threshold: 0 },
    );
    for (const sec of allSections) observer.observe(sec);
    navLinksBySectionId.get(allSections[0].id)?.classList.add("is-active");
  }
}

boot();
