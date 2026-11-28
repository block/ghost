import { buildCatalogMenu } from "#ghost-core";
import type { GhostEmbedSnapshot, GhostGatherResult } from "./types.js";

/** The one selection instruction, shared by the markdown and JSON output. */
export const GATHER_INSTRUCTION =
  "Pull every node whose `for` applies to the task with `ghost pull <id> [<id>…]`. Topic overlap alone is not a match; do not rank or cap. When none apply, run `ghost pull` with no ids for the cover.";

export function gatherGhostPackage(
  snapshot: GhostEmbedSnapshot,
  options: { ask?: string } = {},
): GhostGatherResult {
  const ask = normalizeAsk(options.ask);
  const coverId =
    snapshot.cover.state === "resolved" ? snapshot.cover.id : undefined;
  const nodes = buildCatalogMenu({
    nodes: new Map(snapshot.catalog.nodes),
  }).filter((entry) => entry.id !== coverId);

  return {
    kind: "menu",
    diagnostics: snapshot.invalid,
    ...(ask ? { ask } : {}),
    instruction: GATHER_INSTRUCTION,
    nodes,
  };
}

export function normalizeAsk(ask: string | undefined): string | undefined {
  const normalized = (ask ?? "").trim();
  return normalized.length > 0 ? normalized : undefined;
}
