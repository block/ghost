import { stringify as stringifyYaml } from "yaml";
import type { GhostNodeDocument, GhostNodeFrontmatter } from "./types.js";

/**
 * Serialize a node back to its `---\n<yaml>\n---\n<body>` markdown form.
 * Identity and kind are not serialized; they come from the node's file path.
 */
export function serializeNode(node: GhostNodeDocument): string {
  const yaml = `${stringifyYaml({ for: node.frontmatter.for }).trimEnd()}\n`;
  const body = node.body.replace(/^\n+/, "");
  return `---\n${yaml}---\n${body.length ? `\n${body}\n` : "\n"}`;
}

export type { GhostNodeFrontmatter };
