import { type GhostCatalog, NodeIdSchema, UsageError } from "#ghost-core";

/** Validate the complete selection before any review work; identities are exact. */
export function validateExplicitReviewNodes(
  catalog: GhostCatalog,
  ids: readonly string[] = [],
): string[] {
  const uniqueIds = [...new Set(ids)];
  const invalid = uniqueIds.filter(
    (id) => !NodeIdSchema.safeParse(id).success || !catalog.nodes.has(id),
  );
  if (invalid.length > 0) {
    throw new UsageError(
      `Invalid or unknown review node IDs: ${invalid.map((id) => JSON.stringify(id)).join(", ")}. Run ghost gather --format json with the same --package to find exact node IDs.`,
    );
  }
  return uniqueIds;
}
