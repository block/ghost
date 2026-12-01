import { getCollection } from "astro:content";
import { type DocsPage, entryToPage } from "./docs-tree";

// Every page in the docs tree: hand-written collection entries plus the
// generated reference pages.
export async function allDocsPages(): Promise<DocsPage[]> {
  const entries = await getCollection("docs");
  return entries.map(entryToPage);
}
