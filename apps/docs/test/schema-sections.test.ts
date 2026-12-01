import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loadCliCommands } from "../src/lib/cli-reference";
import { splitSchema } from "../src/lib/schema-sections";

const schema = readFileSync(
  new URL(
    "../../../packages/ghost/src/skill-bundle/references/schema.md",
    import.meta.url,
  ),
  "utf8",
);
const names = loadCliCommands().map((command) => command.name);

describe("splitSchema on the real schema.md", () => {
  const sections = splitSchema(schema, names);

  it("keeps the format sections in the package format page", () => {
    expect(sections.packageFormat).toContain("## Manifest");
    expect(sections.packageFormat).toContain("## Loading diagnostics");
    expect(sections.packageFormat).toContain("Reserved at the root");
  });

  it("moves command behavior and the embed API out of the package format", () => {
    expect(sections.packageFormat).not.toContain("## Command behavior");
    expect(sections.packageFormat).not.toContain("## Embed API");
    expect(sections.packageFormat).not.toContain("# ghost Package Reference");
    expect(sections.packageFormat).not.toContain("name: schema");
  });

  it("attributes every command bullet to its command", () => {
    expect(Object.keys(sections.commandBehavior).sort()).toEqual(
      [
        "gather",
        "init",
        "new",
        "pull",
        "review",
        "skill",
        "stats",
        "validate",
      ].sort(),
    );
    expect(sections.commandBehavior.new).toContain("prepares a workspace");
    expect(sections.commandBehavior.init).toContain("starter package");
    expect(sections.commandBehavior.validate).toContain("exits 1");
    expect(sections.commandBehavior.skill).toContain("ghost skill check");
  });

  it("returns the embed API body without its heading", () => {
    expect(sections.embedApi).toContain("loadGhostSnapshot");
    expect(sections.embedApi).not.toContain("## Embed API");
  });
});

describe("splitSchema on bad bullets", () => {
  const wrap = (bullet: string) =>
    `# T\n\n## Manifest\n\nx\n\n## Command behavior\n\n${bullet}\n\n## Embed API\n\ny\n`;

  it("rejects a bullet for a command the CLI does not have", () => {
    expect(() =>
      splitSchema(wrap("- `ghost frobnicate` does a thing."), names),
    ).toThrow("schema.md command bullet not attributable");
  });

  it("rejects a bullet that does not start with a ghost command", () => {
    expect(() =>
      splitSchema(wrap("- The CLI also does a thing."), names),
    ).toThrow("schema.md command bullet not attributable");
  });

  it("joins continuation lines into the bullet", () => {
    const sections = splitSchema(
      wrap("- `ghost stats` summarizes\n  local events."),
      names,
    );
    expect(sections.commandBehavior.stats).toContain("local events.");
  });
});
