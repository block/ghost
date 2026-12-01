import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { parse } from "yaml";

// Docs parity: every skill-bundle file an agent reads is covered by some docs
// page, so a human reader can learn what the agent learns. Pages declare
// `covers` in frontmatter; generated reference pages declare theirs in
// apps/docs/src/data/generated-coverage.json.

const BUNDLE_DIR = "packages/ghost/src/skill-bundle";
const DOCS_DIR = "apps/docs/src/content/docs";
const GENERATED = "apps/docs/src/data/generated-coverage.json";

/**
 * @param {{ sources: string[]; covers: Record<string, string[]> }} input
 * @returns {string[]}
 */
export function findCoverageGaps({ sources, covers }) {
  const known = new Set(sources);
  const covered = new Set();
  const gaps = [];

  for (const [page, paths] of Object.entries(covers)) {
    for (const path of paths) {
      if (known.has(path)) covered.add(path);
      else gaps.push(`${page} covers ${path}, which does not exist`);
    }
  }
  for (const source of sources) {
    if (!covered.has(source)) {
      gaps.push(`${source} is not covered by any docs page`);
    }
  }
  return gaps;
}

function listSources() {
  const references = readdirSync(join(BUNDLE_DIR, "references"))
    .filter((name) => name.endsWith(".md"))
    .map((name) => `references/${name}`);
  return ["SKILL.md", ...references.sort()];
}

function listMdx(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return listMdx(path);
    return entry.name.endsWith(".mdx") ? [path] : [];
  });
}

function readPageCovers() {
  const covers = {};
  for (const file of listMdx(DOCS_DIR)) {
    const match = /^---\n([\s\S]*?)\n---/.exec(readFileSync(file, "utf8"));
    const data = match ? parse(match[1]) : {};
    covers[relative(DOCS_DIR, file)] = data?.covers ?? [];
  }
  return {
    ...covers,
    ...JSON.parse(readFileSync(GENERATED, "utf8")),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const sources = listSources();
  const covers = readPageCovers();
  const gaps = findCoverageGaps({ sources, covers });

  if (gaps.length > 0) {
    console.error("Docs coverage check failed:");
    for (const gap of gaps) console.error(`  - ${gap}`);
    process.exit(1);
  }
  const pages = Object.values(covers).filter((paths) => paths.length > 0);
  console.log(
    `docs coverage: ${sources.length} sources covered by ${pages.length} pages`,
  );
}
