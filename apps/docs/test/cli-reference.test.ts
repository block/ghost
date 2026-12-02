import { describe, expect, it } from "vitest";
import {
  cliPages,
  loadCliCommands,
  optionDefault,
} from "../src/lib/cli-reference";

describe("cli reference pages", () => {
  const commands = loadCliCommands();
  const pages = cliPages(commands);

  it("has one page per command", () => {
    expect(commands.map((command) => command.name)).not.toContain("manifest");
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
    const stats = pages.find((p) => p.href.endsWith("/stats/"));
    expect(stats?.sublabel).toBe("advanced");
    const orders = pages.map((p) => p.order);
    expect(stats?.order).toBe(Math.max(...orders));
  });

  it("shows no default for a negated flag", () => {
    const pull = commands.find((command) => command.name === "pull");
    const noEvents = pull?.options.find((o) => o.rawName === "--no-events");
    expect(noEvents).toBeDefined();
    expect(optionDefault(noEvents as NonNullable<typeof noEvents>)).toBeNull();
  });

  it("shows a value flag's default", () => {
    const pull = commands.find((command) => command.name === "pull");
    const format = pull?.options.find((o) => o.rawName.startsWith("--format"));
    expect(optionDefault(format as NonNullable<typeof format>)).toBe(
      "markdown",
    );
  });
});
