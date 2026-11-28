import type { GhostCatalog } from "./types.js";

/**
 * One entry in the gather menu: a node presented as `id` + `kind` + `for`,
 * the retrieval payload the agent selects against. The agent matches a
 * natural-language ask against these and pulls applicable nodes; ghost does
 * no NLP and no selection.
 */
export interface CatalogMenuEntry {
  id: string;
  /** The node's kind (filename prefix), when it declares one. */
  kind?: string;
  for?: string;
}

/**
 * Build the gather menu: every authored node, with its kind and `for`
 * payload, sorted by id for stable output. A flat catalog with no anchor or
 * hierarchy; the agent selects from it.
 */
export function buildCatalogMenu(catalog: GhostCatalog): CatalogMenuEntry[] {
  const entries: CatalogMenuEntry[] = [];

  for (const node of catalog.nodes.values()) {
    entries.push({
      id: node.id,
      ...(node.kind !== undefined ? { kind: node.kind } : {}),
      ...(node.for ? { for: node.for } : {}),
    });
  }

  return entries.sort((a, b) => a.id.localeCompare(b.id));
}
