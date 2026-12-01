import { describe, expect, it } from "vitest";
import { findCoverageGaps } from "../../../scripts/check-docs-coverage.mjs";

describe("findCoverageGaps", () => {
  const sources = ["SKILL.md", "references/nodes.md"];

  it("returns no gaps when every source is covered", () => {
    expect(
      findCoverageGaps({
        sources,
        covers: {
          "/docs/": ["SKILL.md"],
          "/docs/concepts/nodes/": ["references/nodes.md"],
        },
      }),
    ).toEqual([]);
  });

  it("names a source no page covers", () => {
    expect(
      findCoverageGaps({
        sources: [...sources, "references/x.md"],
        covers: {
          "/docs/": ["SKILL.md"],
          "/docs/concepts/nodes/": ["references/nodes.md"],
        },
      }),
    ).toEqual(["references/x.md is not covered by any docs page"]);
  });

  it("names a covered path that does not exist", () => {
    const gaps = findCoverageGaps({
      sources,
      covers: {
        "/docs/": ["SKILL.md", "references/nope.md"],
        "/docs/concepts/nodes/": ["references/nodes.md"],
      },
    });
    expect(gaps).toHaveLength(1);
    expect(gaps[0]).toContain("/docs/ covers references/nope.md");
    expect(gaps[0]).toContain("does not exist");
  });
});
