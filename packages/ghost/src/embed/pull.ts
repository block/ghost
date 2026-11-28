import { closestIds, type GhostCatalogNode, UsageError } from "#ghost-core";
import type { PullMiss } from "../observability-events.js";
import type {
  GhostEmbedSnapshot,
  GhostPulledNode,
  GhostPullResult,
} from "./types.js";

/**
 * The cover, then the selected nodes in the order asked. Read-only: bodies
 * come from the snapshot and files under `materials/` are never read.
 */
export function pullGhostNodes(
  snapshot: GhostEmbedSnapshot,
  options: { ids?: readonly string[] } = {},
): GhostPullResult {
  if (snapshot.cover.state === "dangling") {
    throw new UsageError(
      `manifest cover "${snapshot.cover.id}" does not match any node. Fix manifest.yml cover or add .ghost/${snapshot.cover.id}.md before pulling.`,
    );
  }

  const coverId =
    snapshot.cover.state === "resolved" ? snapshot.cover.id : undefined;
  const selectable = new Map(
    [...snapshot.catalog.nodes].filter(([id]) => id !== coverId),
  );
  const selectableIds = [...selectable.keys()];
  const requested = [...new Set(options.ids ?? [])].filter(
    (id) => id !== coverId,
  );
  const known = requested.filter((id) => selectable.has(id));
  const missed: PullMiss[] = requested
    .filter((id) => !selectable.has(id))
    .map((id) => ({ requested: id, suggested: closestIds(id, selectableIds) }));

  if (known.length === 0 && missed.length > 0) {
    return {
      kind: "pull",
      diagnostics: snapshot.invalid,
      requested,
      ids: [],
      missed,
      cover: {
        state: "not-emitted",
        ...(coverId !== undefined ? { id: coverId } : {}),
      },
      nodes: [],
    };
  }

  return {
    kind: "pull",
    diagnostics: snapshot.invalid,
    requested,
    ids: known,
    missed,
    cover:
      snapshot.cover.state === "resolved"
        ? {
            state: "resolved",
            id: snapshot.cover.id,
            node: pulledNode(snapshot.cover.node),
          }
        : { state: "absent" },
    nodes: known.map((id) =>
      pulledNode(selectable.get(id) as GhostCatalogNode),
    ),
  };
}

function pulledNode(node: Readonly<GhostCatalogNode>): GhostPulledNode {
  return {
    id: node.id,
    ...(node.kind !== undefined ? { kind: node.kind } : {}),
    ...(node.for ? { for: node.for } : {}),
    body: node.body,
  };
}
