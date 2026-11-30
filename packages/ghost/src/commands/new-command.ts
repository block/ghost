import type { CAC } from "cac";
import { UsageError } from "#ghost-core";
import { newGhostWorkspace } from "../workspace/new-workspace.js";
import { exitCli, failFromError } from "./errors.js";
import { parseEnumOption } from "./options.js";

export function registerNewCommand(cli: CAC): void {
  cli
    .command(
      "new <dir>",
      "Create a prepared workspace: copy a vessel, copy the packet into .ghost/, record both in ghost.json, and commit a baseline.",
    )
    .option(
      "--vessel <src>",
      "Vessel source: a local directory or a git URL with optional #ref, #ref:path, or #:path",
    )
    .option(
      "--packet <src>",
      "Packet source, in the same forms (default: the vessel's .ghost/, else ./.ghost)",
    )
    .option("--format <fmt>", "Output format: cli or json", { default: "cli" })
    .action(async (dir: string, opts) => {
      try {
        const format = parseEnumOption(opts.format, "--format", [
          "cli",
          "json",
        ] as const);
        if (typeof opts.vessel !== "string" || opts.vessel.length === 0) {
          throw new UsageError(
            "ghost new needs --vessel <src>: a local directory or a git URL.",
          );
        }
        const result = await newGhostWorkspace({
          dir,
          vessel: opts.vessel,
          ...(typeof opts.packet === "string" ? { packet: opts.packet } : {}),
        });
        if (format === "json") {
          process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
        } else {
          process.stdout.write(
            `Created workspace ${result.dir} with packet ${result.record.packet.id} (${result.files.length} files, baseline committed).\n`,
          );
        }
        await exitCli(0);
      } catch (err) {
        await failFromError(err);
      }
    });
}
