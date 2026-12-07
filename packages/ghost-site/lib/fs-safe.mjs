import fs from "node:fs";
import path from "node:path";

/**
 * Resolve `candidatePath` via realpath and verify that the resolved target
 * stays inside `allowedRoot` (also resolved via realpath). Returns the
 * canonical real path when contained, or `null` if missing or outside root.
 */
export function resolveContainedRealPath(candidatePath, allowedRoot) {
  try {
    const realRoot = fs.realpathSync(allowedRoot);
    const realCandidate = fs.realpathSync(candidatePath);
    if (
      realCandidate !== realRoot &&
      !realCandidate.startsWith(realRoot + path.sep)
    ) {
      return null;
    }
    return realCandidate;
  } catch {
    return null;
  }
}

/**
 * Resolve `candidatePath` via realpath and verify it is a contained regular file.
 */
export function resolveContainedRealFile(candidatePath, allowedRoot) {
  const realCandidate = resolveContainedRealPath(candidatePath, allowedRoot);
  if (!realCandidate) return null;
  try {
    return fs.statSync(realCandidate).isFile() ? realCandidate : null;
  } catch {
    return null;
  }
}
