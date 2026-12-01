import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

// The monorepo root, found by walking up from the working directory. Astro
// bundles modules into dist/ at build time, so import.meta.url is not stable.
export function repoRoot(start: string = process.cwd()): string {
  let dir = start;
  while (!existsSync(join(dir, "pnpm-workspace.yaml"))) {
    const parent = dirname(dir);
    if (parent === dir) {
      throw new Error(`no pnpm-workspace.yaml above ${start}`);
    }
    dir = parent;
  }
  return dir;
}
