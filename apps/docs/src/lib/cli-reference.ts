import { execFileSync } from "node:child_process";
import { join } from "node:path";
import type { DocsPage } from "./docs-tree";
import { repoRoot } from "./repo-root";

// The subset of `ghost manifest` output the docs render.
export type CliOption = {
  rawName: string;
  description: string;
  default: unknown;
};

export type CliCommand = {
  name: string;
  rawName: string;
  description: string;
  group?: "core" | "advanced";
  options: CliOption[];
};

// Reads the command manifest from the built CLI, so the reference always
// matches the ghost the repo ships. Requires `pnpm build` first.
export function loadCliCommands(): CliCommand[] {
  const bin = join(repoRoot(), "packages/ghost/dist/bin.js");
  const raw = execFileSync(process.execPath, [bin, "manifest"], {
    encoding: "utf8",
  });
  return JSON.parse(raw).data.commands as CliCommand[];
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
