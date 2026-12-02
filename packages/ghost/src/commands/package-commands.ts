import type { CAC } from "cac";
import { type LintReport, lintGhostPackage } from "../package.js";
import { exitCli, failFromError } from "./errors.js";
import { registerInitCommand } from "./init-command.js";
import { parseEnumOption } from "./options.js";

/**
 * Register ghost package commands on the unified ghost CLI.
 *
 * Verbs author and validate the root `.ghost/` package: `init`
 * (scaffold) and `validate` (manifest shape, node validity, files named under
 * `materials/`, check references, and kind-prefix near misses).
 */
export function registerPackageCommands(cli: CAC): void {
  cli
    .command(
      "validate",
      "Validate the package: manifest, cover, nodes, named materials, and checks.",
    )
    .option(
      "--package <dir>",
      "Use this ghost package directory (default: ./.ghost)",
    )
    .option("--format <fmt>", "Output format: text or json", {
      default: "text",
    })
    .action(async (opts) => {
      try {
        if (cli.args.length > 0) {
          console.error(
            "Error: ghost validate takes no positional arguments. Use --package <dir> for another package directory.",
          );
          await exitCli(2);
          return;
        }
        const format = parseEnumOption(opts.format, "--format", [
          "text",
          "json",
        ] as const);
        const exactPackage =
          typeof opts.package === "string" ? opts.package : undefined;
        const report = await lintGhostPackage(exactPackage, process.cwd());
        writeLintReport(report, format);
        await exitCli(report.errors > 0 ? 1 : 0);
      } catch (err) {
        await failFromError(err);
      }
    });

  registerInitCommand(cli);
}

function writeLintReport(report: LintReport, format: "text" | "json"): void {
  if (format === "json") {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return;
  }

  for (const issue of report.issues) {
    const prefix =
      issue.severity === "error"
        ? "ERROR"
        : issue.severity === "warning"
          ? "WARN "
          : "INFO ";
    const pathSuffix = issue.path ? ` @ ${issue.path}` : "";
    process.stdout.write(
      `${prefix} [${issue.rule}] ${issue.message}${pathSuffix}\n`,
    );
  }
  process.stdout.write(
    `\n${report.errors} error(s), ${report.warnings} warning(s), ${report.info} info\n`,
  );
}
