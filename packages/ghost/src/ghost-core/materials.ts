/**
 * Material locator support for ghost nodes. A material is an explicit
 * repo-relative file path. External resources (sites, Figma files, connector
 * targets) are named in the node's prose, not listed here.
 */
export type GhostMaterial = string;

const URI_SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const WINDOWS_ABSOLUTE_PATH = /^[a-zA-Z]:[\\/]/;

/** Return a human-readable validation error, or null when the locator is valid. */
export function validateMaterialLocator(value: string): string | null {
  if (value.trim() !== value) {
    return "material path must not have leading or trailing whitespace";
  }
  if (value.length === 0) {
    return "material path must not be empty";
  }
  if (WINDOWS_ABSOLUTE_PATH.test(value)) {
    return "material paths must be repo-relative, not absolute paths";
  }
  if (URI_SCHEME.test(value)) {
    return "materials take local file paths only; name an external resource in the node body instead";
  }
  if (value.startsWith("/") || value.startsWith("\\")) {
    return "material paths must be repo-relative, not absolute paths";
  }
  const normalized = value.replace(/\\/g, "/");
  if (
    normalized === ".." ||
    normalized.startsWith("../") ||
    normalized.endsWith("/..") ||
    normalized.includes("/../")
  ) {
    return "material paths must not escape the repo with '..'";
  }
  if (normalized.startsWith("~/")) {
    return "material paths must be repo-relative, not home-relative paths";
  }
  if (/[*?{]/.test(normalized)) {
    return "material paths must name each file explicitly; glob patterns are not supported";
  }
  return null;
}
