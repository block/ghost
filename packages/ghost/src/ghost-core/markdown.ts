import { parse as parseYaml } from "yaml";

export interface ParsedMarkdown {
  /** Raw parsed frontmatter object (unvalidated), or null when absent. */
  frontmatter: Record<string, unknown> | null;
  body: string;
}

/**
 * Split a markdown artifact into its YAML frontmatter and body. The artifact is
 * `---\n<yaml>\n---\n<body>`. Returns `frontmatter: null` when there is no
 * leading frontmatter block (callers report it as an error).
 *
 * Shared by every ghost markdown+frontmatter artifact (checks, nodes): one
 * envelope, one splitter.
 */
export function splitMarkdownFrontmatter(raw: string): ParsedMarkdown {
  const text = raw.replace(/^\uFEFF/, "");
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trim() !== "---") {
    return { frontmatter: null, body: text };
  }
  for (let i = 1; i < lines.length; i++) {
    if (lines[i]?.trim() === "---") {
      const yaml = lines.slice(1, i).join("\n");
      const body = lines.slice(i + 1).join("\n");
      const parsed = parseYaml(yaml);
      const frontmatter =
        parsed && typeof parsed === "object" && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : {};
      return { frontmatter, body: body.replace(/^\n+/, "") };
    }
  }
  // Opening fence with no close: treat the whole thing as body, no frontmatter.
  return { frontmatter: null, body: text };
}

/** Hide fenced code from heading searches while preserving source offsets. */
export function maskFencedCode(body: string): string {
  let opener: string | undefined;
  return body.replace(/[^\r\n]+/g, (line) => {
    if (opener !== undefined) {
      const closer = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)?.[1];
      if (closer?.[0] === opener[0] && closer.length >= opener.length) {
        opener = undefined;
      }
      return " ".repeat(line.length);
    }
    const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (!match || (match[1][0] === "`" && match[2].includes("`"))) return line;
    opener = match[1];
    return " ".repeat(line.length);
  });
}
