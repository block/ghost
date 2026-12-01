import { describe, expect, it } from "vitest";
import {
  type GhostNodeDocument,
  lintGhostNode,
  NodeIdSchema,
  NodeRefSchema,
  parseNode,
  serializeNode,
} from "../../src/ghost-core/node/index.js";

function node(frontmatter: string, body = "Prose body."): string {
  return `---\n${frontmatter}\n---\n\n${body}\n`;
}

describe("ghost.node/v1 schema", () => {
  it("parses and validates a minimal node (for only)", () => {
    const { node: doc, report } = parseNode(node("for: Any view."));
    expect(report.errors).toBe(0);
    expect(doc?.body).toBe("Prose body.");
  });

  it("errors when for is missing, empty, or blank", () => {
    for (const frontmatter of ["", "for: ''", "for: '   '"]) {
      const report = lintGhostNode(node(frontmatter));
      expect(report.errors, frontmatter).toBe(1);
      expect(report.issues[0]?.path, frontmatter).toBe("for");
      expect(report.issues[0]?.message, frontmatter).toContain(
        "`for` is required",
      );
    }
  });

  it("trims for", () => {
    const { node: doc } = parseNode(node("for: '  Any view.  '"));
    expect(doc?.frontmatter.for).toBe("Any view.");
  });

  it("errors when frontmatter is missing", () => {
    const report = lintGhostNode("# just a heading\n\nno frontmatter");
    expect(report.errors).toBe(1);
    expect(report.issues[0]?.rule).toBe("node-missing-frontmatter");
  });

  it("rejects the removed `relates` key (edges are gone)", () => {
    const report = lintGhostNode(
      node("for: Any view.\nrelates:\n  - to: core"),
    );
    expect(report.errors).toBeGreaterThan(0);
  });

  it("rejects free-form keys as unrecognized", () => {
    for (const key of [
      "audience: enterprise",
      "materials:\n  - materials/a.css",
    ]) {
      expect(
        lintGhostNode(node(`for: Any view.\n${key}`)).errors,
        key,
      ).toBeGreaterThan(0);
    }
  });

  it("accepts for (the retrieval payload)", () => {
    expect(lintGhostNode(node("for: Lifecycle email.")).errors).toBe(0);
  });

  it("rejects the context and description keys", () => {
    for (const key of ["context", "description"]) {
      expect(
        lintGhostNode(node(`for: Any view.\n${key}: Lifecycle email.`)).errors,
      ).toBeGreaterThan(0);
    }
  });

  it("round-trips through serialize/parse (frontmatter is properties only)", () => {
    const original: GhostNodeDocument = {
      frontmatter: {
        for: "Near payment, reduce felt risk.",
      },
      body: "Near payment, reduce felt risk.",
    };
    const reparsed = parseNode(serializeNode(original));
    expect(reparsed.report.errors).toBe(0);
    expect(reparsed.node?.frontmatter).toEqual(original.frontmatter);
    expect(reparsed.node?.body).toBe(original.body);
  });

  it("serializes only for", () => {
    expect(
      serializeNode({
        frontmatter: { for: "Checkout trust signals." },
        body: "Near payment, reduce felt risk.",
      }),
    ).toBe(
      "---\nfor: Checkout trust signals.\n---\n\nNear payment, reduce felt risk.\n",
    );
  });

  it("preserves the body verbatim, stripping only frontmatter", () => {
    const body = "# Heading\n\n- a list item\n\nA paragraph with `code`.";
    const { node: doc } = parseNode(node("for: Any view.", body));
    expect(doc?.body).toBe(body);
  });
});

describe("node id / ref grammar (path-based identity)", () => {
  it("accepts flat and nested path ids", () => {
    for (const id of [
      "core",
      "checkout",
      "checkout-trust-signals",
      "marketing/email",
      "a/b/c",
      "email.marketing",
    ]) {
      expect(NodeIdSchema.safeParse(id).success).toBe(true);
    }
  });

  it("rejects malformed ids", () => {
    for (const id of [
      "Checkout",
      "-leading",
      "_leading",
      "/leading-slash",
      "trailing-slash/",
      "double//slash",
      "Bad Ref",
    ]) {
      expect(NodeIdSchema.safeParse(id).success).toBe(false);
    }
  });

  it("accepts local path refs", () => {
    for (const ref of ["core", "marketing/email"]) {
      expect(NodeRefSchema.safeParse(ref).success).toBe(true);
    }
  });

  it("rejects malformed refs (including cross-package colon refs)", () => {
    for (const ref of [
      "Bad Ref",
      "/x",
      "x/",
      "a//b",
      "brand:core/trust",
      "brand:core",
    ]) {
      expect(NodeRefSchema.safeParse(ref).success).toBe(false);
    }
  });
});
