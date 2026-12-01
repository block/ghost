import { describe, expect, it } from "vitest";
import { cliPages, loadCliCommands } from "../src/lib/cli-reference";

describe("cli reference pages", () => {
  const commands = loadCliCommands();
  const pages = cliPages(commands);

  it("has one page per manifest command", () => {
    expect(commands.length).toBeGreaterThanOrEqual(10);
    expect(pages).toHaveLength(commands.length);
  });

  it("gives every page a unique href under /docs/reference/cli/", () => {
    const hrefs = pages.map((page) => page.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
    expect(hrefs).toContain("/docs/reference/cli/gather/");
  });

  it("titles pages with the command name", () => {
    const gather = pages.find((p) => p.href.endsWith("/gather/"));
    expect(gather?.title).toBe("ghost gather");
    expect(gather?.group).toBe("reference");
  });

  it("puts advanced commands under a sublabel after core", () => {
    const manifest = pages.find((p) => p.href.endsWith("/manifest/"));
    expect(manifest?.sublabel).toBe("advanced");
    const orders = pages.map((p) => p.order);
    expect(manifest?.order).toBe(Math.max(...orders));
  });
});
