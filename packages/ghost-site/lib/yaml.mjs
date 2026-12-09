/**
 * YAML helpers backed by the `yaml` package shared with `@design-intelligence/ghost`.
 */

import { parse } from "yaml";

export function parseYaml(input) {
  const parsed = parse(String(input ?? ""));
  return parsed === undefined || parsed === null ? {} : parsed;
}

export function formatYamlScalar(value) {
  if (value === null || value === undefined) return "null";
  if (typeof value === "boolean" || typeof value === "number")
    return String(value);
  const str = String(value);
  if (
    /^[a-zA-Z0-9._/@-]+$/.test(str) &&
    !["true", "false", "null"].includes(str)
  ) {
    return str;
  }
  return JSON.stringify(str);
}
