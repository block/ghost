import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { repoRoot } from "./repo-root";

const ALDER = "examples/alder/.ghost";

// Reads a real file from Alder's package so docs excerpts cannot drift. A
// missing file fails the build instead of rendering an empty figure.
export function readAlderExcerpt(
  path: string,
  opts: { lines?: [number, number] } = {},
): string {
  const relative = `${ALDER}/${path}`;
  const absolute = join(repoRoot(), relative);
  if (!existsSync(absolute)) {
    throw new Error(`docs excerpt missing: ${relative}`);
  }
  const text = readFileSync(absolute, "utf8").replace(/\n$/, "");
  if (!opts.lines) return text;
  const [first, last] = opts.lines;
  return text
    .split("\n")
    .slice(first - 1, last)
    .join("\n");
}
