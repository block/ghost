import type { CAC } from "cac";
import { UsageError } from "#ghost-core";
import { newGhostWorkspace } from "../workspace/new-workspace.js";
import { exitCli, failFromError } from "./errors.js";

export function registerNewCommand(cli: CAC): void {
  cli
    .command(
      "new <dir>",
      "Prepare a workspace from a vessel and a package, with a baseline commit.",
    )
    .option(
      "--vessel <src>",
      "Vessel source: a local directory or a git URL with optional #ref, #ref:path, or #:path",
    )
    .option(
      "--package <src>",
      "Package source, in the same forms (default: the vessel's .ghost/, else the starter)",
    )
    .action(async (dir: string, opts) => {
      try {
        if (typeof opts.vessel !== "string" || opts.vessel.length === 0) {
          throw new UsageError(
            "ghost new needs --vessel <src>: a local directory or a git URL.",
          );
        }
        const result = await newGhostWorkspace({
          dir,
          vessel: opts.vessel,
          ...(typeof opts.package === "string"
            ? { package: opts.package }
            : {}),
        });
        process.stdout.write(
          `Created workspace ${result.dir} with package ${result.id} (${result.files.length} files, baseline committed).\n`,
        );
        await exitCli(0);
      } catch (err) {
        await failFromError(err);
      }
    });
}
