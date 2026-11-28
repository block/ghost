import { dirname, join } from "node:path";
import { readOptionalUtf8 } from "../internal/fs.js";

/** The workspace record `ghost new` writes beside `.ghost/`. */
export const GHOST_WORKSPACE_RECORD = "ghost.json";

export type GhostSourceRecord =
  | { source: string; commit: string }
  | { source: string; digest: string };

export interface GhostWorkspaceRecord {
  template: GhostSourceRecord;
  packet: { id: string } & GhostSourceRecord;
}

/** The packet version stamped on gather and pull events. */
export type GhostPacketStamp =
  | { id: string; commit: string }
  | { id: string; digest: string };

/**
 * Read the packet version from the `ghost.json` beside a package directory.
 * Returns undefined outside a workspace `ghost new` made, or when the record
 * cannot be read; events then carry no packet field.
 */
export async function readPacketStamp(
  packageDir: string,
): Promise<GhostPacketStamp | undefined> {
  try {
    const raw = await readOptionalUtf8(
      join(dirname(packageDir), GHOST_WORKSPACE_RECORD),
    );
    if (raw === undefined) return undefined;
    const packet = (JSON.parse(raw) as Partial<GhostWorkspaceRecord>).packet;
    if (!packet || typeof packet.id !== "string") return undefined;
    if ("commit" in packet && typeof packet.commit === "string") {
      return { id: packet.id, commit: packet.commit };
    }
    if ("digest" in packet && typeof packet.digest === "string") {
      return { id: packet.id, digest: packet.digest };
    }
    return undefined;
  } catch {
    return undefined;
  }
}
