import { getCollection } from "astro:content";
import { cliPages, loadCliCommands } from "./cli-reference";
import { type DocsPage, entryToPage } from "./docs-tree";

// Generated reference pages that have no collection entry of their own.
export const REFERENCE_PAGES: DocsPage[] = [
  {
    href: "/docs/reference/package-format/",
    title: "package format",
    for: "Looking up the exact shape of a ghost package and its files.",
    group: "reference",
    order: 1,
  },
  {
    href: "/docs/reference/exports/",
    title: "exports and environment",
    for: "Embedding ghost in a host or configuring where it reads a package.",
    group: "reference",
    order: 2,
  },
];

// Every page in the docs tree: hand-written collection entries plus the
// generated reference pages.
export async function allDocsPages(): Promise<DocsPage[]> {
  const entries = await getCollection("docs");
  return [
    ...entries.map(entryToPage),
    ...REFERENCE_PAGES,
    ...cliPages(loadCliCommands()),
  ];
}

export function referencePage(href: string): DocsPage {
  const page = REFERENCE_PAGES.find((candidate) => candidate.href === href);
  if (!page) throw new Error(`no reference page at ${href}`);
  return page;
}
