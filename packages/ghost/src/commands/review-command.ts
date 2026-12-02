import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { promisify } from "node:util";
import type { CAC } from "cac";
import { UsageError } from "#ghost-core";
import { loadGhostPackage, resolveGhostPackage } from "../package.js";
import { validateExplicitReviewNodes } from "../review/resolve.js";
import {
  buildReviewPacket,
  formatReviewPacket,
} from "../review/review-packet.js";
import { exitCli, failFromError } from "./errors.js";
import { parseEnumOption } from "./options.js";

const execFileAsync = promisify(execFile);

export function registerReviewCommand(cli: CAC): void {
  cli
    .command(
      "review",
      "Print an advisory review packet: the diff, every check with the guidance it references, and nodes named with --node.",
    )
    .option(
      "--package <dir>",
      "Use this ghost package directory (default: ./.ghost)",
    )
    .option(
      "--node <id>",
      "Add this node's guidance to the packet; repeat for several ids",
    )
    .option("--base <ref>", "Git ref to diff against (default: HEAD)")
    .option("--diff <path>", "Read diff from a file, or '-' for stdin")
    .option("--format <fmt>", "Output format: markdown or json", {
      default: "markdown",
    })
    .action(async (opts) => {
      try {
        const format = parseEnumOption(opts.format, "--format", [
          "markdown",
          "json",
        ] as const);

        const paths = resolveGhostPackage(opts.package, process.cwd());
        const ghostPackage = await loadGhostPackage(paths);
        const nodeIds = validateExplicitReviewNodes(
          ghostPackage.catalog,
          normalizeNodeOption(opts.node),
        );
        const hasCheckFiles =
          ghostPackage.checks.size + ghostPackage.invalidChecks.length > 0;
        if (!hasCheckFiles && nodeIds.length === 0) {
          console.error(
            "Error: nothing to review against. The package has no checks; name guidance with --node <id>, or add checks under checks/.",
          );
          await exitCli(2);
          return;
        }
        const diffText = await resolveDiff({
          base: opts.base,
          diff: opts.diff,
        });
        const packet = buildReviewPacket(ghostPackage, diffText, { nodeIds });
        process.stdout.write(
          format === "json"
            ? `${JSON.stringify(packet, null, 2)}\n`
            : formatReviewPacket(packet),
        );
        await exitCli(0);
      } catch (err) {
        await failFromError(err);
      }
    });
}

function normalizeNodeOption(value: unknown): string[] {
  if (value === undefined) return [];
  const values = Array.isArray(value) ? value : [value];
  return values.map((id: unknown) => {
    if (typeof id !== "string" || id.trim().length === 0) {
      throw new UsageError(
        "--node requires a nonempty node ID for each occurrence.",
      );
    }
    return id;
  });
}

async function resolveDiff(options: {
  base?: string;
  diff?: string;
}): Promise<string> {
  if (options.diff === "-") return readStdin();
  if (options.diff !== undefined) {
    return readFile(resolve(process.cwd(), options.diff), "utf8");
  }
  const base = options.base ?? "HEAD";
  const { stdout } = await execFileAsync("git", ["diff", base], {
    maxBuffer: 64 * 1024 * 1024,
  });
  return stdout;
}

function readStdin(): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => {
      data += chunk;
    });
    process.stdin.on("end", () => resolvePromise(data));
    process.stdin.on("error", reject);
  });
}
