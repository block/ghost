import type {
  CatalogMenuEntry,
  GhostCatalogNode,
  GhostPackageManifest,
} from "#ghost-core";
import type { PullMiss } from "../observability-events.js";
import type { LoadedCheck } from "../scan/check-files.js";
import type { ReadOnlySnapshotMap } from "./readonly-map.js";

export type GhostCoverState =
  | {
      state: "resolved";
      id: string;
      node: Readonly<GhostCatalogNode>;
    }
  | {
      state: "absent";
    }
  | {
      state: "dangling";
      id: string;
    };

export interface GhostEmbedSnapshot {
  package: Readonly<{
    id: string;
    dir: string;
    manifest: Readonly<GhostPackageManifest>;
    manifestRaw: string;
  }>;
  catalog: Readonly<{
    nodes: ReadOnlySnapshotMap<string, Readonly<GhostCatalogNode>>;
  }>;
  cover: GhostCoverState;
  checks: ReadOnlySnapshotMap<string, Readonly<LoadedCheck>>;
  invalid: readonly Readonly<{ file: string; message: string }>[];
  invalidChecks: readonly Readonly<{ file: string; message: string }>[];
}

export interface GhostGatherResult {
  kind: "menu";
  /** Invalid guidance files skipped during loading; never includes checks. */
  diagnostics: GhostEmbedSnapshot["invalid"];
  ask?: string;
  /** How to select from the menu. */
  instruction: string;
  /** Every selectable node; a resolved cover is excluded. */
  nodes: readonly CatalogMenuEntry[];
}

export interface GhostPulledNode {
  id: string;
  kind?: string;
  for?: string;
  body: string;
}

export type GhostPullCover =
  | {
      state: "resolved";
      id: string;
      node: GhostPulledNode;
    }
  | {
      state: "absent";
    }
  | {
      /** No packet was assembled because every selected id missed. */
      state: "not-emitted";
      id?: string;
    };

export interface GhostPullResult {
  kind: "pull";
  /** Invalid guidance files skipped during loading, including all-miss pulls. */
  diagnostics: GhostEmbedSnapshot["invalid"];
  /** Caller-selected ids after de-duplicating and removing a cover alias. */
  requested: readonly string[];
  ids: readonly string[];
  missed: readonly PullMiss[];
  cover: GhostPullCover;
  nodes: readonly GhostPulledNode[];
}
