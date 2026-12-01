export const GHOST_NODE_SCHEMA = "ghost.node/v1" as const;

/**
 * A node's frontmatter: descriptive properties only. Identity, kind, and
 * containment are not here — the file path is the node id, and the optional
 * filename prefix is the kind. The prose body carries the design expression;
 * why / with-what / how-assembled are drafting prompts, never fields.
 */
/**
 * A node's frontmatter: the `for` line only. Identity and kind come from the
 * file path; the prose body carries the guidance and names any files by
 * their package path.
 */
export interface GhostNodeFrontmatter {
  /**
   * Retrieval payload shown by gather: the situation or activity this
   * guidance is for. Together with the node's id, it is how an agent decides
   * applicability. Required.
   */
  for: string;
}

export interface GhostNodeDocument {
  frontmatter: GhostNodeFrontmatter;
  /** The markdown body: prose design expression. */
  body: string;
}

export type GhostNodeLintSeverity = "error" | "warning" | "info";

export interface GhostNodeLintIssue {
  severity: GhostNodeLintSeverity;
  rule: string;
  message: string;
  path?: string;
}

export interface GhostNodeLintReport {
  issues: GhostNodeLintIssue[];
  errors: number;
  warnings: number;
  info: number;
}
