import { dirname, join } from "node:path";
import { readOptionalUtf8 } from "../internal/fs.js";

/** The workspace record `ghost new` writes beside `.ghost/`. */
export const GHOST_WORKSPACE_RECORD = "ghost.json";

/**
 * Where a template or packet came from and which version was copied.
 * `source` is a git URL (credentials removed) or a local directory relative
 * to the workspace. `ref` is the ref asked for, `path` the directory inside
 * the source, and `commit` or `digest` the version actually copied.
 */
export type GhostSourceRecord = {
  source: string;
  ref?: string;
  path?: string;
} & ({ commit: string } | { digest: string });

export interface GhostWorkspaceRecord {
  template: GhostSourceRecord;
  packet: { id: string } & GhostSourceRecord;
}

/** The packet version stamped on gather and pull events. */
export type GhostPacketStamp =
  | { id: string; commit: string }
  | { id: string; digest: string };

export interface GhostPacketStampResult {
  packet?: GhostPacketStamp;
  /** Set when a `ghost.json` exists but cannot be read as a record. */
  warning?: string;
}

/**
 * Read the packet version from the `ghost.json` beside a package directory.
 * Outside a workspace `ghost new` made there is no stamp and no warning. A
 * record that exists but cannot be read gives a warning, and events then
 * carry no packet field.
 */
export async function readPacketStamp(
  packageDir: string,
): Promise<GhostPacketStampResult> {
  const path = join(dirname(packageDir), GHOST_WORKSPACE_RECORD);
  let raw: string | undefined;
  try {
    raw = await readOptionalUtf8(path);
  } catch (err) {
    return { warning: unreadable(path, err) };
  }
  if (raw === undefined) return {};
  let packet: Partial<GhostWorkspaceRecord["packet"]> | undefined;
  try {
    packet = (JSON.parse(raw) as Partial<GhostWorkspaceRecord>).packet;
  } catch (err) {
    return { warning: unreadable(path, err) };
  }
  if (packet && typeof packet.id === "string") {
    if ("commit" in packet && typeof packet.commit === "string") {
      return { packet: { id: packet.id, commit: packet.commit } };
    }
    if ("digest" in packet && typeof packet.digest === "string") {
      return { packet: { id: packet.id, digest: packet.digest } };
    }
  }
  return {
    warning: `${path} has no packet id with a commit or digest; events carry no packet version.`,
  };
}

function unreadable(path: string, err: unknown): string {
  const reason = err instanceof Error ? err.message : String(err);
  return `${path} cannot be read (${reason}); events carry no packet version.`;
}
