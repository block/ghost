import { describe, expect, it } from "vitest";
import {
  buildDocsTree,
  DOC_GROUPS,
  type DocsPage,
  entryToPage,
  neighbors,
} from "../src/lib/docs-tree";

const entry = (id: string, order = 1, title = id) => ({
  id,
  data: { title, for: `for ${id}`, order },
});

describe("entryToPage", () => {
  it("maps the overview to the docs root", () => {
    expect(entryToPage(entry("get-started/overview")).href).toBe("/docs/");
  });

  it("maps other pages to /docs/<group>/<slug>/", () => {
    const page = entryToPage(entry("concepts/nodes"));
    expect(page.href).toBe("/docs/concepts/nodes/");
    expect(page.group).toBe("concepts");
  });

  it("rejects a page in an unknown group", () => {
    expect(() => entryToPage(entry("misc/foo"))).toThrow(
      "docs page misc/foo is in unknown group misc",
    );
  });
});

describe("buildDocsTree", () => {
  const pages: DocsPage[] = [
    entryToPage(entry("guides/write-a-node", 2)),
    entryToPage(entry("concepts/nodes", 2)),
    entryToPage(entry("concepts/the-package", 1)),
    entryToPage(entry("get-started/overview", 1)),
    entryToPage(entry("guides/author-a-package", 1)),
  ];

  it("orders groups as DOC_GROUPS and drops empty ones", () => {
    const tree = buildDocsTree(pages);
    expect(tree.map((g) => g.group.id)).toEqual([
      "get-started",
      "concepts",
      "guides",
    ]);
    const order = DOC_GROUPS.map((g) => g.id);
    expect(order.indexOf("get-started")).toBeLessThan(order.indexOf("guides"));
  });

  it("sorts pages within a group by order", () => {
    const tree = buildDocsTree(pages);
    expect(tree[1].pages.map((p) => p.href)).toEqual([
      "/docs/concepts/the-package/",
      "/docs/concepts/nodes/",
    ]);
  });

  it("keeps every href base-free and slash-terminated", () => {
    for (const page of pages) {
      expect(page.href.startsWith("/docs/")).toBe(true);
      expect(page.href.endsWith("/")).toBe(true);
    }
  });

  it("finds neighbors across group boundaries", () => {
    const tree = buildDocsTree(pages);
    const first = neighbors(tree, "/docs/");
    expect(first.prev).toBeUndefined();
    expect(first.next?.href).toBe("/docs/concepts/the-package/");

    const crossing = neighbors(tree, "/docs/concepts/nodes/");
    expect(crossing.prev?.href).toBe("/docs/concepts/the-package/");
    expect(crossing.next?.href).toBe("/docs/guides/author-a-package/");

    const last = neighbors(tree, "/docs/guides/write-a-node/");
    expect(last.next).toBeUndefined();
  });
});
