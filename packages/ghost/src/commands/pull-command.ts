import type { CAC } from "cac";
import type { GhostPulledNode, GhostPullResult } from "../embed/index.js";
import { loadGhostSnapshot, pullGhostNodes } from "../embed/index.js";
import { formatLoadDiagnostics } from "../internal/load-diagnostics.js";
import { appendGhostEvent, resolveRunId } from "../observability-events.js";
import { GHOST_EVENTS_FILENAME, resolveGhostPackage } from "../package.js";
import { readPacketStamp } from "../workspace/record.js";
import { exitCli, failFromError } from "./errors.js";
import { parseEnumOption } from "./options.js";

export function registerPullCommand(cli: CAC): void {
  cli
    .command(
      "pull [...ids]",
      "Emit the package cover plus named node bodies, and append the pull to the events tape.",
    )
    .option(
      "--package <dir>",
      "Use this ghost package directory (default: ./.ghost)",
    )
    .option("--format <fmt>", "Output format: markdown or json", {
      default: "markdown",
    })
    .option("--no-events", `Skip appending to .ghost/${GHOST_EVENTS_FILENAME}`)
    .option(
      "--run <id>",
      "Attribute the tape event to this run id (default: GHOST_RUN_ID)",
    )
    .action(async (ids: string[] | undefined, opts) => {
      try {
        const format = parseEnumOption(opts.format, "--format", [
          "markdown",
          "json",
        ] as const);

        const paths = resolveGhostPackage(opts.package, process.cwd());
        const snapshot = await loadGhostSnapshot(paths);
        const result = pullGhostNodes(snapshot, { ids: ids ?? [] });

        for (const miss of result.missed) {
          const hint =
            miss.suggested.length > 0
              ? ` (did you mean ${miss.suggested.map((s) => `\`${s}\``).join(", ")}?)`
              : "";
          console.error(`Warning: unknown node \`${miss.requested}\`${hint}`);
        }
        if (result.missed.length > 0) {
          console.error("Run `ghost gather` to list every node.");
        }

        if (result.ids.length === 0 && result.missed.length > 0) {
          if (result.diagnostics.length > 0) {
            console.error(formatLoadDiagnostics(result.diagnostics));
          }
          await exitCli(2);
          return;
        }

        if (opts.events !== false) {
          const runId = resolveRunId(opts.run);
          const { packet, warning } = await readPacketStamp(paths.packageDir);
          if (warning) console.error(`warning: ${warning}`);
          await appendGhostEvent(paths.packageDir, {
            event: "pull",
            ...(runId ? { run: runId } : {}),
            ...(packet ? { packet } : {}),
            ids: [...result.ids],
            ...(result.cover.state === "resolved"
              ? { cover: result.cover.id }
              : {}),
            ...(result.missed.length > 0 ? { missed: [...result.missed] } : {}),
          });
        }

        if (format === "json") {
          process.stdout.write(
            `${JSON.stringify(formatPullJson(result), null, 2)}\n`,
          );
        } else {
          process.stdout.write(formatPullMarkdown(result));
        }
        await exitCli(0);
      } catch (err) {
        await failFromError(err);
      }
    });
}

function formatPullJson(result: GhostPullResult): Record<string, unknown> {
  return {
    kind: "pull",
    diagnostics: result.diagnostics,
    requested: result.requested,
    ids: result.ids,
    ...(result.missed.length > 0 ? { missed: result.missed } : {}),
    cover:
      result.cover.state === "resolved"
        ? {
            state: "resolved",
            id: result.cover.id,
            node: formatPullJsonNode(result.cover.node),
          }
        : result.cover,
    nodes: result.nodes.map(formatPullJsonNode),
  };
}

function formatPullMarkdown(result: GhostPullResult): string {
  const sections: string[] = [];
  if (result.diagnostics.length > 0) {
    sections.push(formatLoadDiagnostics(result.diagnostics));
  }
  if (result.cover.state === "resolved") {
    sections.push(formatNodeMarkdown(result.cover.node));
  }
  for (const node of result.nodes) {
    sections.push(formatNodeMarkdown(node));
  }

  return `${sections.join("\n\n---\n\n")}\n`;
}

function formatNodeMarkdown(node: GhostPulledNode): string {
  const lines = [`# \`${node.id}\``];
  if (node.for) lines.push("", `Applies when: ${node.for}`);
  lines.push("", node.body.trim());
  return lines.join("\n");
}

function formatPullJsonNode(node: GhostPulledNode): Record<string, unknown> {
  return {
    id: node.id,
    ...(node.kind !== undefined ? { kind: node.kind } : {}),
    ...(node.for ? { for: node.for } : {}),
    body: node.body,
  };
}
