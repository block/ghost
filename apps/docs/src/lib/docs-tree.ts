// Pure page-tree logic for the docs section. No Astro imports, so vitest can
// load it directly. Hrefs are base-free; layouts wrap them in sitePath().

export type DocGroupId =
  | "get-started"
  | "concepts"
  | "guides"
  | "reference"
  | "examples";

export const DOC_GROUPS: { id: DocGroupId; label: string }[] = [
  { id: "get-started", label: "get started" },
  { id: "concepts", label: "concepts" },
  { id: "guides", label: "guides" },
  { id: "reference", label: "reference" },
  { id: "examples", label: "examples" },
];

export type DocsPage = {
  href: string;
  title: string;
  for: string;
  group: DocGroupId;
  order: number;
  sublabel?: string;
};

export type DocsTree = {
  group: (typeof DOC_GROUPS)[number];
  pages: DocsPage[];
}[];

const OVERVIEW_ID = "get-started/overview";

function isGroup(value: string): value is DocGroupId {
  return DOC_GROUPS.some((group) => group.id === value);
}

export function entryToPage(entry: {
  id: string;
  data: { title: string; for: string; order: number };
}): DocsPage {
  const [folder, ...rest] = entry.id.split("/");
  if (!isGroup(folder) || rest.length === 0) {
    throw new Error(`docs page ${entry.id} is in unknown group ${folder}`);
  }
  const href =
    entry.id === OVERVIEW_ID
      ? "/docs/"
      : `/docs/${entry.id.replace(/\/$/, "")}/`;
  return {
    href,
    title: entry.data.title,
    for: entry.data.for,
    group: folder,
    order: entry.data.order,
  };
}

function comparePages(a: DocsPage, b: DocsPage): number {
  // Pages under a sublabel follow the group's unlabeled pages.
  const labeled = Number(Boolean(a.sublabel)) - Number(Boolean(b.sublabel));
  return labeled || a.order - b.order || a.title.localeCompare(b.title);
}

export function buildDocsTree(pages: DocsPage[]): DocsTree {
  return DOC_GROUPS.map((group) => ({
    group,
    pages: pages.filter((page) => page.group === group.id).sort(comparePages),
  })).filter((entry) => entry.pages.length > 0);
}

export function neighbors(
  tree: DocsTree,
  href: string,
): { prev?: DocsPage; next?: DocsPage } {
  const flat = tree.flatMap((entry) => entry.pages);
  const index = flat.findIndex((page) => page.href === href);
  if (index === -1) return {};
  return { prev: flat[index - 1], next: flat[index + 1] };
}
