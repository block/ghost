import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { DocsPage } from "./docs-tree";
import { repoRoot } from "./repo-root";

// The subset of the CLI command manifest the docs render.
export type CliOption = {
  rawName: string;
  description: string;
  default: unknown;
  negated?: boolean;
};

export type CliCommand = {
  name: string;
  rawName: string;
  description: string;
  group?: "core" | "advanced";
  options: CliOption[];
};

// Reads the command manifest from the built CLI through its public
// `@design-intelligence/ghost/cli` export, so the reference always matches
// the ghost the repo ships. Requires `pnpm build` first. A child process keeps
// this synchronous for Astro's getStaticPaths and the content loader.
export function loadCliCommands(): CliCommand[] {
  const cli = pathToFileURL(join(repoRoot(), "packages/ghost/dist/cli.js"));
  const script = `import { buildCli, buildCliManifest } from ${JSON.stringify(cli.href)};
process.stdout.write(JSON.stringify(buildCliManifest(buildCli(), "ghost").commands));`;
  const raw = execFileSync(
    process.execPath,
    ["--input-type=module", "--eval", script],
    { encoding: "utf8" },
  );
  return JSON.parse(raw) as CliCommand[];
}

export function cliHref(name: string): string {
  return `/docs/reference/cli/${name}/`;
}

export function cliPages(commands: CliCommand[]): DocsPage[] {
  const core = commands.filter((command) => command.group !== "advanced");
  const advanced = commands.filter((command) => command.group === "advanced");
  return [...core, ...advanced].map((command, index) => ({
    href: cliHref(command.name),
    title: `ghost ${command.name}`,
    for: command.description,
    group: "reference",
    order: 10 + index,
    ...(command.group === "advanced" ? { sublabel: "advanced" } : {}),
  }));
}

// The default to print beside a flag, or null for none. A negated flag such
// as --no-events stores the default of the positive option, so it has none
// of its own to show.
export function optionDefault(option: CliOption): string | null {
  if (option.negated) return null;
  const value = option.default;
  return value === null || value === undefined || value === ""
    ? null
    : String(value);
}
