import { describe, expect, it } from "vitest";
import { rehypeBaseLinks } from "../src/lib/rehype-base-links.mjs";

type Node = {
  type: string;
  tagName?: string;
  properties?: { href?: string };
  children?: Node[];
};

const link = (href: string): Node => ({
  type: "element",
  tagName: "a",
  properties: { href },
  children: [],
});

function run(base: string, hrefs: string[]): (string | undefined)[] {
  const tree: Node = { type: "root", children: hrefs.map(link) };
  rehypeBaseLinks({ base })(tree);
  return (tree.children ?? []).map((node) => node.properties?.href);
}

describe("rehypeBaseLinks", () => {
  it("prefixes root-relative links with the base", () => {
    expect(run("/ghost/", ["/docs/concepts/nodes/"])).toEqual([
      "/ghost/docs/concepts/nodes/",
    ]);
  });

  it("leaves external, anchor, relative, and protocol-relative links alone", () => {
    const hrefs = [
      "https://github.com/block/ghost",
      "#gather",
      "nodes/",
      "//cdn.example",
    ];
    expect(run("/ghost/", hrefs)).toEqual(hrefs);
  });

  it("is a no-op when the base is the root", () => {
    expect(run("/", ["/docs/"])).toEqual(["/docs/"]);
  });

  it("does not double-prefix a link that already carries the base", () => {
    expect(run("/ghost/", ["/ghost/docs/"])).toEqual(["/ghost/docs/"]);
  });
});
