import { z } from "zod";

/**
 * A node id is its path within the package, `.md` dropped (`marketing/email`).
 * Directory nesting is only file organization; it does not create parents,
 * ancestors, or semantic hierarchy. A segment is a permissive lowercase slug
 * (alphanumeric plus `.` `_` `-`); segments join with `/`. No leading,
 * trailing, or doubled slash. Ids are computed by the loader from the file
 * path, never authored in frontmatter.
 */
const NODE_ID_PATTERN = /^[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*)*$/;

const NodeIdSchema = z.string().min(1).regex(NODE_ID_PATTERN, {
  message:
    "node id must be a path of lowercase slug segments joined by '/' (alphanumeric plus . _ -, no leading/trailing/doubled slash)",
});

const NodeRefSchema = z.string().min(1).regex(NODE_ID_PATTERN, {
  message: "node ref must be a path id like 'marketing/email'",
});

/**
 * Zod schema for a `ghost.node/v1` frontmatter block: a `for` line and
 * nothing else. Identity and kind come from the node's file path; files are
 * named in the body by their package path.
 */
export const GhostNodeFrontmatterSchema = z
  .object({
    for: z.string().min(1).optional(),
  })
  .strict();

export { NodeIdSchema, NodeRefSchema };
