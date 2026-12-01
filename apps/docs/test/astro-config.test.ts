import { describe, expect, it } from "vitest";
import config from "../astro.config.mjs";

describe("astro config", () => {
  // Shiki writes per-token inline colors from a dark theme, which the site's
  // --doc-* roles cannot override; code renders in the page's own text color.
  it("turns off syntax highlighting", () => {
    expect(config.markdown?.syntaxHighlight).toBe(false);
  });
});
