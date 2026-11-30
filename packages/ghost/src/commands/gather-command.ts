import type { CAC } from "cac";
import { type CatalogMenuEntry, UsageError } from "#ghost-core";
import type { GhostGatherResult } from "../embed/index.js";
import { gatherGhostPackage, loadGhostSnapshot } from "../embed/index.js";
import { formatLoadDiagnostics } from "../internal/load-diagnostics.js";
import { appendGhostEvent, resolveRunId } from "../observability-events.js";
import { resolveGhostPackage } from "../package.js";
import { exitCli, failFromError } from "./errors.js";
import {
  parseEnumOption,
  resolveUniversalPackage,
  warnUniversalVersion,
} from "./options.js";

export function registerGatherCommand(cli: CAC): void {
  cli
    .command(
      "gather [...ask]",
      "Emit the complete available guidance menu so the agent can pull applicable nodes.",
    )
    .option(
      "--package <dir>",
      "Use this ghost package directory (default: ./.ghost)",
    )
    .option("--universal <dir>", "Use this universal guidance package")
    .option("--format <fmt>", "Output format: markdown or json", {
      default: "markdown",
    })
    .option("--no-events", "Skip appending selection events")
    .option(
      "--run <id>",
      "Attribute the tape event to this run id (default: GHOST_RUN_ID)",
    )
    .action(async (askParts: string[] | undefined, opts) => {
      try {
        const format = parseEnumOption(opts.format, "--format", [
          "markdown",
          "json",
        ] as const);

        const ask = normalizeAskParts(askParts);
        const paths = resolveGhostPackage(opts.package, process.cwd());
        const snapshot = await loadGhostSnapshot(
          paths,
          resolveUniversalPackage(opts.universal),
        );
        if (format === "json")
          warnUniversalVersion(snapshot.cascade?.versionWarning);
        if (format === "markdown" && ask === undefined) {
          throw new UsageError(
            "gather needs a task. Run `ghost gather <ask>`. For package inspection, use `ghost gather --format json`.",
          );
        }
        const menu = gatherGhostPackage(snapshot, { ask });
        const runId = resolveRunId(opts.run);
        if (opts.events !== false)
          await appendGhostEvent(paths.packageDir, {
            event: "gather",
            ...(runId ? { run: runId } : {}),
            ...(menu.ask ? { ask: menu.ask } : {}),
            menu: menu.nodes.map((entry) => entry.id),
            ...(menu.provenance ? { provenance: menu.provenance } : {}),
          });

        // ghost does no selection. It emits the complete catalog; the agent
        // reads the ask against it and pulls the nodes whose described
        // conditions apply.
        const args = snapshot.cascade
          ? [
              "--package",
              quoteArgument(paths.packageDir),
              ...(snapshot.cascade.universalDir
                ? ["--universal", quoteArgument(snapshot.cascade.universalDir)]
                : []),
            ].join(" ")
          : undefined;
        if (format === "json") {
          process.stdout.write(
            `${JSON.stringify(formatGatherJson(menu, args), null, 2)}\n`,
          );
        } else {
          const continuation = args
            ? `\nKeep the same package options for pull, validate, and review:\n\n    ${args}\n`
            : "";
          process.stdout.write(
            formatMenuMarkdown(
              menu,
              !!snapshot.universalGlossary?.kinds.length,
            ) + continuation,
          );
        }
        await exitCli(0);
      } catch (err) {
        await failFromError(err);
      }
    });
}

function normalizeAskParts(askParts: string[] | undefined): string | undefined {
  const ask = (askParts ?? []).join(" ").trim();
  return ask.length > 0 ? ask : undefined;
}

function quoteArgument(value: string): string {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

function formatGatherJson(
  menu: GhostGatherResult,
  args?: string,
): Record<string, unknown> {
  return {
    kind: menu.kind,
    diagnostics: menu.diagnostics,
    ...(menu.ask ? { ask: menu.ask } : {}),
    source: menu.source,
    contract: menu.contract,
    next: {
      command: args ? `ghost pull [<id>…] ${args}` : "ghost pull [<id>…]",
    },
    coverage: menu.coverage,
    ...(menu.kinds !== undefined ? { kinds: menu.kinds } : {}),
    ...(menu.provenance
      ? {
          provenance: menu.provenance,
          core: menu.core,
          automatic: menu.automatic,
        }
      : {}),
    nodes: menu.nodes,
  };
}

function formatMenuMarkdown(
  menu: GhostGatherResult,
  includeUnusedKinds: boolean,
): string {
  if (!menu.ask) {
    throw new UsageError("Markdown gather output requires a task.");
  }

  const lines: string[] = [
    "# Guidance menu",
    "",
    ...(menu.diagnostics.length > 0
      ? [formatLoadDiagnostics(menu.diagnostics), ""]
      : []),
    `${menu.contract.completeness.complete ? "This is the complete, unfiltered menu." : "This menu is incomplete because invalid guidance was skipped."} For the task below, check every \`Applies when\` condition and pull every applicable ID. The entries have not been selected or ranked.`,
    "",
    "## Task",
    "",
    menu.ask,
    "",
    "## Available guidance",
    "",
    "Pull the applicable IDs together with `ghost pull <id> [<id>…]`.",
    menu.contract.selection.instruction,
    menu.contract.ifNoneApply,
    "",
  ];

  if (menu.automatic?.length) {
    lines.push(
      "### Automatically included on pull",
      "",
      "Every pull delivers these in full. Do not request them by ID.",
      "",
      ...menu.automatic.flatMap((entry) => [
        `- \`${entry.id}\``,
        ...(entry.for?.trim() ? [`  - Applies when: ${entry.for.trim()}`] : []),
      ]),
      "",
    );
  }
  const kinds = menu.kinds ?? [];
  const groups = groupMenuByKind(menu.nodes, kinds, includeUnusedKinds);
  for (const group of groups) {
    lines.push(group.kind ? `### ${group.kind}` : "### Other guidance", "");
    const purpose = kinds.find((kind) => kind.name === group.kind)?.purpose;
    if (purpose) lines.push(purpose, "");
    for (const entry of group.entries) {
      lines.push(`- \`${entry.id}\``);
      if (entry.for?.trim()) {
        lines.push(`  - Applies when: ${entry.for.trim()}`);
      }
    }
    lines.push("");
  }

  return `${lines.join("\n").trimEnd()}\n`;
}

interface MenuGroup {
  kind: string | undefined;
  entries: CatalogMenuEntry[];
}

function groupMenuByKind(
  menu: readonly CatalogMenuEntry[],
  kinds: NonNullable<GhostGatherResult["kinds"]>,
  includeUnusedKinds: boolean,
): MenuGroup[] {
  const declaredOrder = kinds.map((kind) => kind.name);
  const declaredSet = new Set(declaredOrder);
  const groups = new Map<string | undefined, CatalogMenuEntry[]>();

  for (const entry of menu) {
    const key = entry.kind;
    const group = groups.get(key);
    if (group) {
      group.push(entry);
    } else {
      groups.set(key, [entry]);
    }
  }

  for (const group of groups.values()) {
    group.sort((a, b) => a.id.localeCompare(b.id));
  }

  const undeclaredKinds = [...groups.keys()]
    .filter((key): key is string => key !== undefined && !declaredSet.has(key))
    .sort((a, b) => a.localeCompare(b));

  const orderedKeys: (string | undefined)[] = [
    ...kinds
      .filter(
        ({ name, purpose }) =>
          groups.has(name) || (includeUnusedKinds && purpose),
      )
      .map(({ name }) => name),
    ...undeclaredKinds,
    ...(groups.has(undefined) ? [undefined] : []),
  ];

  return orderedKeys.map((kind) => ({ kind, entries: groups.get(kind) ?? [] }));
}
