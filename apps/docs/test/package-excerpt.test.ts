import { describe, expect, it } from "vitest";
import { readAlderExcerpt } from "../src/lib/package-excerpt";

describe("readAlderExcerpt", () => {
  it("reads a file from Alder's package", () => {
    expect(readAlderExcerpt("index.md")).toContain("for:");
  });

  it("returns an inclusive line range", () => {
    const excerpt = readAlderExcerpt("index.md", { lines: [1, 3] });
    expect(excerpt.split("\n")).toHaveLength(3);
    expect(excerpt.startsWith("---")).toBe(true);
  });

  it("fails loudly when a named excerpt is missing", () => {
    expect(() => readAlderExcerpt("nope.md")).toThrow(
      "docs excerpt missing: examples/alder/.ghost/nope.md",
    );
  });
});
