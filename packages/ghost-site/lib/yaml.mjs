/**
 * Zero-dependency YAML subset parser for Ghost manifests, node frontmatter,
 * glossary files, asset manifests, and site.config.yml.
 */

export function parseFrontmatter(markdown) {
  const normalized = String(markdown ?? "").replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n") && normalized !== "---") {
    return { data: {}, body: normalized };
  }
  const endIdx = normalized.indexOf("\n---", 3);
  if (endIdx === -1) {
    return { data: {}, body: normalized };
  }
  const afterClose = normalized.slice(endIdx + 4);
  if (afterClose.length > 0 && !afterClose.startsWith("\n")) {
    return { data: {}, body: normalized };
  }
  const yamlText = normalized.slice(4, endIdx);
  const body = afterClose.replace(/^\n/, "");
  return {
    data: parseYaml(yamlText) ?? {},
    body,
  };
}

export function parseYaml(input) {
  const rawLines = String(input ?? "")
    .replace(/\r\n/g, "\n")
    .split("\n");
  const lines = [];

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const indent = countIndent(line);
    lines.push({
      indent,
      text: line.slice(indent),
      raw: line,
      lineNumber: i + 1,
    });
  }

  if (lines.length === 0) return {};

  const state = { lines, idx: 0 };
  return parseBlock(state, lines[0].indent);
}

function countIndent(line) {
  let i = 0;
  while (i < line.length && line[i] === " ") i++;
  return i;
}

function stripInlineComment(value) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (ch === "\\" && inDouble) {
      i++;
      continue;
    }
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === "#" && !inSingle && !inDouble) {
      if (i === 0 || /\s/.test(value[i - 1])) {
        return value.slice(0, i).trimEnd();
      }
    }
  }
  return value.trimEnd();
}

function parseScalar(raw) {
  const cleaned = stripInlineComment(raw.trim());
  if (cleaned === "" || cleaned === "null" || cleaned === "~") return null;
  if (cleaned === "true") return true;
  if (cleaned === "false") return false;

  if (cleaned.startsWith('"') && cleaned.endsWith('"') && cleaned.length >= 2) {
    try {
      return JSON.parse(cleaned);
    } catch {
      return cleaned.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
    }
  }
  if (cleaned.startsWith("'") && cleaned.endsWith("'") && cleaned.length >= 2) {
    return cleaned.slice(1, -1).replace(/''/g, "'");
  }
  if (cleaned.startsWith("[") && cleaned.endsWith("]")) {
    return parseInlineArray(cleaned.slice(1, -1));
  }
  if (cleaned.startsWith("{") && cleaned.endsWith("}")) {
    return parseInlineObject(cleaned.slice(1, -1));
  }
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(cleaned)) {
    return Number(cleaned);
  }
  return cleaned;
}

function splitTopLevel(inner, delimiter = ",") {
  const parts = [];
  let current = "";
  let inSingle = false;
  let inDouble = false;
  let depth = 0;

  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === "\\" && inDouble) {
      current += ch + (inner[i + 1] ?? "");
      i++;
      continue;
    }
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (!inSingle && !inDouble) {
      if (ch === "[" || ch === "{") depth++;
      else if (ch === "]" || ch === "}") depth--;
      else if (ch === delimiter && depth === 0) {
        parts.push(current.trim());
        current = "";
        continue;
      }
    }
    current += ch;
  }
  if (current.trim().length > 0) parts.push(current.trim());
  return parts;
}

function parseInlineArray(inner) {
  const trimmed = inner.trim();
  if (!trimmed) return [];
  return splitTopLevel(trimmed, ",").map(parseScalar);
}

function parseInlineObject(inner) {
  const trimmed = inner.trim();
  if (!trimmed) return {};
  const obj = {};
  for (const part of splitTopLevel(trimmed, ",")) {
    const pair = splitKeyValue(part);
    if (pair) {
      obj[pair.key] = parseScalar(pair.value);
    }
  }
  return obj;
}

function splitKeyValue(text) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\\" && inDouble) {
      i++;
      continue;
    }
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === ":" && !inSingle && !inDouble) {
      const next = text[i + 1];
      if (next === undefined || next === " " || next === "\t") {
        const rawKey = text.slice(0, i).trim();
        const key = unquoteKey(rawKey);
        const value = text.slice(i + 1).trim();
        return { key, value };
      }
    }
  }
  return null;
}

function unquoteKey(key) {
  if (
    (key.startsWith('"') && key.endsWith('"')) ||
    (key.startsWith("'") && key.endsWith("'"))
  ) {
    return key.slice(1, -1);
  }
  return key;
}

function parseBlockScalar(state, parentIndent, indicator) {
  const folded = indicator.startsWith(">");
  const collected = [];
  let blockIndent = null;

  while (state.idx < state.lines.length) {
    const entry = state.lines[state.idx];
    if (entry.indent <= parentIndent) break;
    if (blockIndent === null) blockIndent = entry.indent;
    collected.push(entry.raw.slice(Math.min(blockIndent, entry.indent)));
    state.idx++;
  }

  return folded ? collected.join(" ") : collected.join("\n");
}

function parseBlock(state, baseIndent) {
  const first = state.lines[state.idx];
  if (!first) return {};
  if (first.text === "-" || first.text.startsWith("- ")) {
    return parseSequence(state, baseIndent);
  }
  return parseMapping(state, baseIndent);
}

function parseSequence(state, baseIndent) {
  const arr = [];
  while (state.idx < state.lines.length) {
    const entry = state.lines[state.idx];
    if (entry.indent < baseIndent) break;
    if (entry.indent > baseIndent) break;
    if (!(entry.text === "-" || entry.text.startsWith("- "))) break;

    const rest = entry.text.slice(1).trim();
    state.idx++;

    if (!rest) {
      if (
        state.idx < state.lines.length &&
        state.lines[state.idx].indent > baseIndent
      ) {
        arr.push(parseBlock(state, state.lines[state.idx].indent));
      } else {
        arr.push(null);
      }
      continue;
    }

    // Check for inline mapping on the sequence line, e.g. `- name: shared`
    const pair = splitKeyValue(rest);
    if (
      pair &&
      !rest.startsWith('"') &&
      !rest.startsWith("'") &&
      !rest.startsWith("{") &&
      !rest.startsWith("[")
    ) {
      const obj = {};
      const itemIndent = entry.indent + 2;
      if (!pair.value) {
        if (
          state.idx < state.lines.length &&
          state.lines[state.idx].indent > itemIndent
        ) {
          obj[pair.key] = parseBlock(state, state.lines[state.idx].indent);
        } else {
          obj[pair.key] = null;
        }
      } else if (/^[|>][-+]?$/.test(pair.value)) {
        obj[pair.key] = parseBlockScalar(state, itemIndent, pair.value);
      } else {
        obj[pair.key] = parseScalar(pair.value);
      }

      // Consume sibling keys indented under this sequence item
      while (state.idx < state.lines.length) {
        const next = state.lines[state.idx];
        if (next.indent < itemIndent) break;
        if (
          next.indent === baseIndent &&
          (next.text === "-" || next.text.startsWith("- "))
        )
          break;
        const nextPair = splitKeyValue(next.text);
        if (!nextPair) break;
        state.idx++;
        if (!nextPair.value) {
          if (
            state.idx < state.lines.length &&
            state.lines[state.idx].indent > next.indent
          ) {
            obj[nextPair.key] = parseBlock(
              state,
              state.lines[state.idx].indent,
            );
          } else {
            obj[nextPair.key] = null;
          }
        } else if (/^[|>][-+]?$/.test(nextPair.value)) {
          obj[nextPair.key] = parseBlockScalar(
            state,
            next.indent,
            nextPair.value,
          );
        } else {
          obj[nextPair.key] = parseScalar(nextPair.value);
        }
      }

      arr.push(obj);
      continue;
    }

    arr.push(parseScalar(rest));
  }
  return arr;
}

function parseMapping(state, baseIndent) {
  const obj = {};
  while (state.idx < state.lines.length) {
    const entry = state.lines[state.idx];
    if (entry.indent < baseIndent) break;
    if (entry.indent > baseIndent) break;
    if (entry.text === "-" || entry.text.startsWith("- ")) break;

    const pair = splitKeyValue(entry.text);
    if (!pair) {
      state.idx++;
      continue;
    }

    state.idx++;
    if (!pair.value) {
      if (
        state.idx < state.lines.length &&
        state.lines[state.idx].indent > baseIndent
      ) {
        obj[pair.key] = parseBlock(state, state.lines[state.idx].indent);
      } else {
        obj[pair.key] = null;
      }
    } else if (/^[|>][-+]?$/.test(pair.value)) {
      obj[pair.key] = parseBlockScalar(state, baseIndent, pair.value);
    } else {
      obj[pair.key] = parseScalar(pair.value);
    }
  }
  return obj;
}

export function formatYamlScalar(value) {
  if (value === null || value === undefined) return "null";
  if (typeof value === "boolean" || typeof value === "number")
    return String(value);
  const str = String(value);
  if (
    /^[a-zA-Z0-9._/@-]+$/.test(str) &&
    !["true", "false", "null"].includes(str)
  ) {
    return str;
  }
  return JSON.stringify(str);
}
