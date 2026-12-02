import type { CAC } from "cac";
import { initGhostPackage } from "../package.js";
import { exitCli, failFromError } from "./errors.js";

export function registerInitCommand(cli: CAC): void {
  cli
    .command(
      "init",
      "Write the starter package to .ghost/: manifest, cover, starter nodes, and provisional materials.",
    )
    .option("--package <dir>", "Exact ghost package directory to initialize")
    .option("--force", "Overwrite existing ghost package files")
    .action(async (opts) => {
      try {
        if (cli.args.length > 0) {
          console.error(
            "Error: ghost init takes no positional arguments. Use --package <dir> for an exact package directory.",
          );
          await exitCli(2);
          return;
        }
        const exactPackage =
          typeof opts.package === "string" ? opts.package : undefined;
        const result = await initGhostPackage(exactPackage, process.cwd(), {
          force: Boolean(opts.force),
        });

        process.stdout.write(
          `Initialized ghost package: ${result.paths.dir}\n`,
        );
        for (const relativePath of result.written) {
          process.stdout.write(`  ${relativePath}\n`);
        }
        process.stdout.write(
          "Add review checks with `ghost checks init` when you want them.\n",
        );
        await exitCli(0);
      } catch (err) {
        await failFromError(err);
      }
    });
}
