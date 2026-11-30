// Lints the workspace. First, every `.ghost/` path a page or stylesheet links
// must exist: that path is the contract with the package. Then stylelint runs
// over the CSS and HTML. When stylelint is not installed, that part is
// skipped with a note: installing is the launcher's job, not the agent's.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const SKIPPED = new Set([".git", ".ghost", "node_modules"]);
const LINK =
  /(?:href|src)\s*=\s*["']([^"']+)["']|url\(\s*["']?([^"')]+?)["']?\s*\)|@import\s+["']([^"']+)["']/g;

function* pages(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIPPED.has(entry.name)) yield* pages(path);
    } else if (/\.(css|html)$/.test(entry.name)) {
      yield path;
    }
  }
}

const missing = [];
for (const file of pages(".")) {
  for (const match of readFileSync(file, "utf8").matchAll(LINK)) {
    const link = (match[1] ?? match[2] ?? match[3] ?? "").split(/[?#]/)[0];
    if (!link.includes(".ghost/") || /^[a-z]+:|^\/\//i.test(link)) continue;
    const path = link.startsWith("/")
      ? join(".", link)
      : join(dirname(file), link);
    if (!existsSync(path)) missing.push(`${file}: ${link} does not exist`);
  }
}
if (missing.length > 0) {
  console.error(
    `${missing.join("\n")}\nThe package in .ghost/ does not have a file this workspace links.`,
  );
  process.exit(1);
}

const bin = "node_modules/.bin/stylelint";
if (!existsSync(bin)) {
  console.log(
    "stylelint skipped: dependencies are not installed (npm install).",
  );
  process.exit(0);
}
const result = spawnSync(bin, ["**/*.{css,html}", "--allow-empty-input"], {
  stdio: "inherit",
});
process.exit(result.status ?? 1);
