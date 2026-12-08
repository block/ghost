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

/**
 * Walk `materials/` once with realpath containment and cycle protection,
 * returning a deterministic sorted list of bundled material files shared by
 * font, asset, CSS, and JSON extractors.
 */
export function discoverBundledMaterials(packageDir) {
  const materialsDir = path.join(packageDir, "materials");
  const realMaterialsDir = resolveContainedRealPath(materialsDir, packageDir);
  if (!realMaterialsDir) return [];
  try {
    if (!fs.statSync(realMaterialsDir).isDirectory()) return [];
  } catch {
    return [];
  }

  const files = [];
  const visitedDirs = new Set([realMaterialsDir]);

  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const full = path.join(dir, entry.name);
      const realFull = resolveContainedRealPath(full, packageDir);
      if (!realFull) continue;

      let stat;
      try {
        stat = fs.statSync(realFull);
      } catch {
        continue;
      }

      if (stat.isDirectory()) {
        if (visitedDirs.has(realFull)) continue;
        visitedDirs.add(realFull);
        walk(full);
      } else if (stat.isFile()) {
        files.push({
          absPath: full,
          realPath: realFull,
          relPath: path.relative(packageDir, full).split(path.sep).join("/"),
          relFromMaterials: path
            .relative(materialsDir, full)
            .split(path.sep)
            .join("/"),
          name: entry.name,
          ext: path.extname(entry.name).toLowerCase(),
        });
      }
    }
  }
  walk(materialsDir);
  return files.sort((a, b) => a.relPath.localeCompare(b.relPath));
}
