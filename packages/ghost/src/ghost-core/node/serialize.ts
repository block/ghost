import { stringify as stringifyYaml } from "yaml";
import type { GhostNodeDocument, GhostNodeFrontmatter } from "./types.js";

/**
 * Serialize a node back to its `---\n<yaml>\n---\n<body>` markdown form.
 * Identity and kind are not serialized; they come from the node's file path.
 * A node with no `for` emits an empty block.
 */
export function serializeNode(node: GhostNodeDocument): string {
  const yaml =
    node.frontmatter.for === undefined
      ? ""
      : `${stringifyYaml({ for: node.frontmatter.for }).trimEnd()}\n`;
  const body = node.body.replace(/^\n+/, "");
  return `---\n${yaml}---\n${body.length ? `\n${body}\n` : "\n"}`;
}

export type { GhostNodeFrontmatter };
