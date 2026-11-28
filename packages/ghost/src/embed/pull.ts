import {
  closestIds,
  type GhostCatalogNode,
  type ResolvedMaterial,
  resolveMaterials,
  UsageError,
} from "#ghost-core";
import type { PullMiss } from "../observability-events.js";
import { GHOST_MATERIALS_DIR } from "../scan/constants.js";
import type {
  GhostEmbedSnapshot,
  GhostPulledNode,
  GhostPullFallback,
  GhostPullOrder,
  GhostPullResult,
} from "./types.js";

interface PulledNode {
  node: GhostCatalogNode;
  materials: ResolvedMaterial[];
}

export const GHOST_DEFAULT_FALLBACK_BODY =
  "The package has no authored policy for decisions its selected guidance does not cover. Continue with ordinary reasoning for reversible choices. Ask before consequential, irreversible, or brand-defining choices. Never present provisional reasoning as ghost-backed guidance.";

const NO_GUIDANCE_HEADING = /^##[ \t]+If no guidance applies[ \t]*$/im;

export async function pullGhostNodes(
  snapshot: GhostEmbedSnapshot,
  options: {
    ids?: readonly string[];
    repoRoot: string;
    order?: GhostPullOrder;
  },
): Promise<GhostPullResult> {
  if (snapshot.cover.state === "dangling") {
    throw new UsageError(
      `manifest cover "${snapshot.cover.id}" does not match any node. Fix manifest.yml cover or add .ghost/${snapshot.cover.id}.md before pulling.`,
    );
  }

  const coverId =
    snapshot.cover.state === "resolved" ? snapshot.cover.id : undefined;
  const selectableNodes = new Map(
    [...snapshot.catalog.nodes].filter(([id]) => id !== coverId),
  );
  const selectableIds = [...selectableNodes.keys()];
  const requested = [...new Set(options.ids ?? [])];
  const selectedRequested = requested.filter((id) => id !== coverId);
  const known = selectedRequested.filter((id) => selectableNodes.has(id));
  const missed: PullMiss[] = selectedRequested
    .filter((id) => !selectableNodes.has(id))
    .map((id) => ({ requested: id, suggested: closestIds(id, selectableIds) }));

  if (known.length === 0 && missed.length > 0) {
    return emptyMissResult(
      selectedRequested,
      missed,
      coverId,
      snapshot.invalid,
    );
  }

  const givenNodes = known.map(
    (id) => selectableNodes.get(id) as GhostCatalogNode,
  );
  const orderedSelectedNodes =
    (options.order ?? "steering") === "given"
      ? givenNodes
      : orderPulledNodes(givenNodes);
  const nodesToPull = [
    ...(snapshot.cover.state === "resolved" ? [snapshot.cover.node] : []),
    ...orderedSelectedNodes,
  ];
  const packageDir = snapshot.package.dir;
  const pulledNodes = await resolvePulledNodes(
    nodesToPull,
    options.repoRoot,
    packageDir,
  );
  const coverPulled =
    snapshot.cover.state === "resolved" ? pulledNodes[0] : undefined;
  const selectedPulled =
    snapshot.cover.state === "resolved" ? pulledNodes.slice(1) : pulledNodes;
  const fallback = fallbackForCover(snapshot.cover);

  return {
    kind: "pull",
    diagnostics: snapshot.invalid,
    requested: selectedRequested,
    ids: known,
    missed,
    cover:
      coverPulled !== undefined
        ? {
            state: "resolved",
            id: coverPulled.node.id,
            node: formatPulledNode(coverPulled),
          }
        : { state: "absent" },
    ...(fallback ? { fallback } : {}),
    nodes: selectedPulled.map(formatPulledNode),
  };
}

function emptyMissResult(
  requested: readonly string[],
  missed: readonly PullMiss[],
  coverId: string | undefined,
  diagnostics: GhostPullResult["diagnostics"],
): GhostPullResult {
  return {
    kind: "pull",
    diagnostics,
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

/**
 * Resolve each node's materials to repo-relative paths. Contents are never
 * pasted: the node's prose says when a file is needed and the agent opens it.
 * A path shared by several nodes is listed under each of them.
 */
async function resolvePulledNodes(
  nodes: readonly GhostCatalogNode[],
  repoRoot: string,
  packageDir: string,
): Promise<PulledNode[]> {
  return Promise.all(
    nodes.map(async (node) => ({
      node,
      materials: await resolveMaterials(node.materials, {
        repoRoot,
        packageDir,
        materialsDir: GHOST_MATERIALS_DIR,
      }),
    })),
  );
}

function orderPulledNodes(
  nodes: readonly GhostCatalogNode[],
): GhostCatalogNode[] {
  return nodes
    .map((node, index) => ({
      node,
      index,
      bucket: steeringBucket(node),
    }))
    .sort((a, b) => a.bucket - b.bucket || a.index - b.index)
    .map((entry) => entry.node);
}

function steeringBucket(node: GhostCatalogNode): number {
  if (node.concrete) return 1;
  return 2;
}

function formatPulledNode({ node, materials }: PulledNode): GhostPulledNode {
  return {
    id: node.id,
    ...(node.kind !== undefined ? { kind: node.kind } : {}),
    ...(node.for ? { for: node.for } : {}),
    ...(node.materials !== undefined ? { materials } : {}),
    body: node.body,
  };
}

function fallbackForCover(
  cover: GhostEmbedSnapshot["cover"],
): GhostPullFallback | undefined {
  if (cover.state === "absent") {
    return { source: "ghost-default", body: GHOST_DEFAULT_FALLBACK_BODY };
  }
  if (
    cover.state === "resolved" &&
    !NO_GUIDANCE_HEADING.test(cover.node.body)
  ) {
    return { source: "ghost-default", body: GHOST_DEFAULT_FALLBACK_BODY };
  }
  return undefined;
}
