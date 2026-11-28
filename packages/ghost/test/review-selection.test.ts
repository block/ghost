import { describe, expect, it } from "vitest";
import {
  type GhostCatalog,
  type GhostCatalogNode,
  UsageError,
} from "#ghost-core";
import { validateExplicitReviewNodes } from "../src/review/resolve.js";

function node(id: string): GhostCatalogNode {
  return { id, slug: id, body: "# Guidance\n\n## Details\n\nKeep it clear." };
}

function catalog(...nodes: GhostCatalogNode[]): GhostCatalog {
  return { nodes: new Map(nodes.map((entry) => [entry.id, entry])) };
}

const guidance = catalog(
  node("brand"),
  node("voice"),
  node("voice.md"),
  node("marketing/email"),
);

describe("validateExplicitReviewNodes", () => {
  it("defaults to no explicit nodes", () => {
    expect(validateExplicitReviewNodes(guidance)).toEqual([]);
  });

  it("deduplicates stably without changing the input or normalizing identities", () => {
    const ids = Object.freeze([
      "marketing/email",
      "brand",
      "voice.md",
      "voice",
      "brand",
      "marketing/email",
    ]);
    expect(validateExplicitReviewNodes(guidance, ids)).toEqual([
      "marketing/email",
      "brand",
      "voice.md",
      "voice",
    ]);
    expect(ids).toHaveLength(6);
  });

  it("reports all invalid and unknown IDs with a discovery fix", () => {
    const invalid = [
      "missing",
      "brand.md",
      "*.md",
      "brand > Details",
      "../voice",
      ".ghost/voice.md",
      " marketing/email",
      "marketing//email",
      "Brand",
      "",
    ];
    let caught: unknown;
    try {
      validateExplicitReviewNodes(guidance, ["brand", ...invalid, "brand"]);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(UsageError);
    const error = caught as UsageError;
    expect(error.exitCode).toBe(2);
    for (const id of invalid)
      expect(error.message).toContain(JSON.stringify(id));
    expect(error.message).toContain("ghost gather --format json");
    expect(error.message).toContain("same --package");
  });

  it("deduplicates repeated invalid IDs in the diagnostic", () => {
    expect(() =>
      validateExplicitReviewNodes(guidance, ["missing", "missing", "other"]),
    ).toThrow('Invalid or unknown review node IDs: "missing", "other".');
  });
});
