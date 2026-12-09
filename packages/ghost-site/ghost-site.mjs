#!/usr/bin/env node
/**
 * ghost-site: lightweight open-source companion CLI that turns any `.ghost/`
 * brand package into an auto-synced, AI-customizable brand guidelines site.
 *
 * Verbs:
 *   ghost-site init <package-dir> [--out <dir>] [--universal <dir>] [--force-theme]
 *   ghost-site sync [--out <dir>] [--package <dir>] [--universal <dir>]
 *   ghost-site serve [--out <dir>] [--port <port>]
 */

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compilePackage } from "./lib/compile.mjs";
import { HTML_EXAMPLE_CSP } from "./lib/extract-assets.mjs";
import { resolveContainedRealPath } from "./lib/fs-safe.mjs";
import { formatYamlScalar, parseYaml } from "./lib/yaml.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const STARTER_THEME_DIR = path.join(__dirname, "starter-theme");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".txt": "text/plain; charset=utf-8",
  ".yml": "text/yaml; charset=utf-8",
  ".yaml": "text/yaml; charset=utf-8",
};

function parseArgs(argv) {
  const args = argv.slice(2);
  const command = args[0] && !args[0].startsWith("-") ? args[0] : "help";
  const positionals = [];
  const flags = {};

  for (
    let i = command === "help" && args[0]?.startsWith("-") ? 0 : 1;
    i < args.length;
    i++
  ) {
    const token = args[i];
    if (token === "--help" || token === "-h") {
      flags.help = true;
    } else if (token.startsWith("--")) {
      const eqIdx = token.indexOf("=");
      if (eqIdx !== -1) {
        flags[token.slice(2, eqIdx)] = token.slice(eqIdx + 1);
      } else {
        const key = token.slice(2);
        const next = args[i + 1];
        if (next !== undefined && !next.startsWith("--")) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positionals.push(token);
    }
  }

  return { command, positionals, flags };
}

function printHelp() {
  console.log(`ghost-site: deterministic brand guideline site companion for ghost (.ghost/)

Usage:
  node ghost-site.mjs init <package-dir> [--out <dir>] [--universal <dir>] [--force-theme]
  node ghost-site.mjs sync [--out <dir>] [--package <dir>] [--universal <dir>]
  node ghost-site.mjs serve [--out <dir>] [--port <port>]

Commands:
  init   Scaffold site.config.yml + theme/ (if absent) and compile generated/
  sync   Recompile generated/ from .ghost/ without touching theme/ or site.config.yml
  serve  Start a zero-dependency local static preview server (default port 4173)
`);
}

function copyDirIfNeeded(srcDir, dstDir, force = false) {
  if (fs.existsSync(dstDir) && !force) {
    return false;
  }
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const src = path.join(srcDir, entry.name);
    const dst = path.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      copyDirIfNeeded(src, dst, true);
    } else {
      fs.copyFileSync(src, dst);
    }
  }
  return true;
}

function writeRootRedirect(outDir) {
  const rootIndex = path.join(outDir, "index.html");
  if (fs.existsSync(rootIndex)) return false;
  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="refresh" content="0; url=./theme/" />
    <title>Redirecting to Brand Guidelines…</title>
  </head>
  <body>
    <p>Opening <a href="./theme/">Brand Guidelines</a>…</p>
  </body>
</html>
`;
  fs.writeFileSync(rootIndex, html, "utf8");
  return true;
}

function writeDefaultSiteConfig(outDir, packageDir, universalDir) {
  const configPath = path.join(outDir, "site.config.yml");
  if (fs.existsSync(configPath)) return false;

  const relPkg = path
    .relative(outDir, path.resolve(packageDir))
    .split(path.sep)
    .join("/");
  const lines = [
    "# Human & AI-owned site configuration (never overwritten by `ghost-site sync`).",
    "source:",
    `  package: ${formatYamlScalar(relPkg)}`,
  ];
  if (universalDir) {
    const relUni = path
      .relative(outDir, path.resolve(universalDir))
      .split(path.sep)
      .join("/");
    lines.push(`  universal: ${formatYamlScalar(relUni)}`);
  }
  lines.push(
    "",
    "# Optional overrides:",
    '# title: "Your Brand"',
    '# subtitle: "Living brand guidelines"',
    "# chapterOrder:",
    "#   - foundation",
    "#   - context",
    "# hiddenKinds: []",
    "# intros:",
    '#   overview: "Optional human-written intro paragraph."',
    "",
  );
  fs.writeFileSync(configPath, lines.join("\n"), "utf8");
  return true;
}

function resolveSourcesFromConfig(outDir, flags) {
  const configPath = path.join(outDir, "site.config.yml");
  let config = {};
  if (fs.existsSync(configPath)) {
    config = parseYaml(fs.readFileSync(configPath, "utf8")) ?? {};
  }

  const rawPkg = flags.package ?? config?.source?.package ?? null;
  const rawUni = flags.universal ?? config?.source?.universal ?? null;

  if (!rawPkg) {
    throw new Error(
      `No ghost package path provided. Pass --package <dir> or set source.package in ${configPath}`,
    );
  }

  const packageDir = path.isAbsolute(rawPkg)
    ? rawPkg
    : flags.package
      ? path.resolve(process.cwd(), rawPkg)
      : path.resolve(outDir, rawPkg);

  const universalDir = rawUni
    ? path.isAbsolute(rawUni)
      ? rawUni
      : flags.universal
        ? path.resolve(process.cwd(), rawUni)
        : path.resolve(outDir, rawUni)
    : null;

  return { packageDir, universalDir, config };
}

function canonicalPath(p) {
  const resolved = path.resolve(p);
  try {
    return fs.realpathSync(resolved);
  } catch {
    return resolved;
  }
}

function findExistingSiteConfigPath(outDir) {
  for (const name of ["site.config.yml", "site.config.yaml"]) {
    const candidate = path.join(outDir, name);
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function assertInitMatchesExistingConfig(
  resolvedOut,
  resolvedPkg,
  resolvedUni,
) {
  const configPath = findExistingSiteConfigPath(resolvedOut);
  if (!configPath) return;

  const config = parseYaml(fs.readFileSync(configPath, "utf8")) ?? {};
  const savedRawPkg = config?.source?.package ?? null;
  if (savedRawPkg) {
    const savedPkg = path.isAbsolute(savedRawPkg)
      ? savedRawPkg
      : path.resolve(resolvedOut, savedRawPkg);
    if (canonicalPath(savedPkg) !== canonicalPath(resolvedPkg)) {
      throw new Error(
        `Existing site config at ${configPath} sets source.package to "${savedRawPkg}" (${savedPkg}), which does not match "${resolvedPkg}". Update source.package in ${configPath} or pass a different --out directory.`,
      );
    }
  }

  const savedRawUni = config?.source?.universal ?? null;
  const savedUni = savedRawUni
    ? path.isAbsolute(savedRawUni)
      ? savedRawUni
      : path.resolve(resolvedOut, savedRawUni)
    : null;
  const uniMismatch =
    (savedUni === null) !== (resolvedUni === null) ||
    (savedUni !== null &&
      resolvedUni !== null &&
      canonicalPath(savedUni) !== canonicalPath(resolvedUni));
  if (uniMismatch) {
    throw new Error(
      `Existing site config at ${configPath} sets source.universal to ${savedRawUni ? `"${savedRawUni}" (${savedUni})` : "(unset)"}, which does not match ${resolvedUni ? `"${resolvedUni}"` : "(unset)"}. Update source.universal in ${configPath} or pass a different --out directory.`,
    );
  }
}

export async function runInit({
  packageDir,
  outDir,
  universalDir = null,
  forceTheme = false,
}) {
  const resolvedOut = path.resolve(outDir);
  const resolvedPkg = path.resolve(packageDir);
  const resolvedUni = universalDir ? path.resolve(universalDir) : null;

  assertInitMatchesExistingConfig(resolvedOut, resolvedPkg, resolvedUni);

  fs.mkdirSync(resolvedOut, { recursive: true });
  const createdConfig = writeDefaultSiteConfig(
    resolvedOut,
    resolvedPkg,
    resolvedUni,
  );
  const createdTheme = copyDirIfNeeded(
    STARTER_THEME_DIR,
    path.join(resolvedOut, "theme"),
    forceTheme,
  );
  writeRootRedirect(resolvedOut);

  const compiled = await compilePackage({
    packageDir: resolvedPkg,
    outDir: resolvedOut,
    universalDir: resolvedUni,
  });

  return {
    outDir: resolvedOut,
    createdConfig,
    createdTheme,
    ...compiled,
  };
}

export async function runSync({
  outDir,
  packageDir = null,
  universalDir = null,
}) {
  const resolvedOut = path.resolve(outDir);
  const resolved = resolveSourcesFromConfig(resolvedOut, {
    package: packageDir,
    universal: universalDir,
  });

  return compilePackage({
    packageDir: resolved.packageDir,
    outDir: resolvedOut,
    universalDir: resolved.universalDir,
  });
}

export function startServer({ outDir, port = 4173, host = "127.0.0.1" }) {
  const rootDir = path.resolve(outDir);
  if (!fs.existsSync(rootDir)) {
    throw new Error(`Site directory does not exist: ${rootDir}`);
  }

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || "/", `http://${host}:${port}`);
    let pathname = decodeURIComponent(reqUrl.pathname);

    if (pathname === "/" || pathname === "") {
      res.writeHead(302, { Location: "/theme/" });
      res.end();
      return;
    }

    if (pathname.endsWith("/")) {
      pathname += "index.html";
    }

    const absTarget = path.resolve(rootDir, `.${pathname}`);
    if (absTarget !== rootDir && !absTarget.startsWith(rootDir + path.sep)) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Forbidden");
      return;
    }

    let entryExists = false;
    try {
      fs.lstatSync(absTarget);
      entryExists = true;
    } catch {
      entryExists = false;
    }

    if (!entryExists) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not Found");
      return;
    }

    const realTarget = resolveContainedRealPath(absTarget, rootDir);
    if (!realTarget) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Forbidden");
      return;
    }

    const filePath = realTarget;
    if (fs.statSync(filePath).isDirectory()) {
      res.writeHead(302, {
        Location: `${reqUrl.pathname.replace(/\/?$/, "/")}`,
      });
      res.end();
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const mime = MIME_TYPES[ext] || "application/octet-stream";
    const headers = {
      "Content-Type": mime,
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
    };
    const relServed = path
      .relative(rootDir, absTarget)
      .split(path.sep)
      .join("/");
    if (
      (ext === ".html" ||
        ext === ".htm" ||
        ext === ".xhtml" ||
        ext === ".svg") &&
      relServed.startsWith("generated/assets/")
    ) {
      headers["Content-Security-Policy"] = HTML_EXAMPLE_CSP;
    }
    res.writeHead(200, headers);
    fs.createReadStream(filePath).pipe(res);
  });

  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(port, host, () => {
      const addr = server.address();
      const actualPort = typeof addr === "object" && addr ? addr.port : port;
      resolve({
        server,
        url: `http://${host}:${actualPort}/theme/`,
        port: actualPort,
      });
    });
  });
}

async function main() {
  const { command, positionals, flags } = parseArgs(process.argv);

  if (flags.help || command === "help") {
    printHelp();
    process.exit(0);
  }

  try {
    if (command === "init") {
      const pkgDir = positionals[0] || flags.package;
      if (!pkgDir) {
        throw new Error(
          "Usage: ghost-site init <package-dir> [--out <dir>] [--universal <dir>]",
        );
      }
      const outDir = flags.out || path.join(process.cwd(), "site");
      const result = await runInit({
        packageDir: pkgDir,
        outDir,
        universalDir: flags.universal || null,
        forceTheme: Boolean(flags["force-theme"]),
      });
      console.log(
        `Initialized "${result.brandData.overview.title}" at ${result.outDir}\n` +
          `  - theme/: ${result.createdTheme ? "created from starter-theme" : "preserved existing"}\n` +
          `  - generated/: ${result.brandData.packageMeta.nodeCount} brand nodes, ` +
          `${result.brandData.tokens.directions.length} palette direction(s), ` +
          `${result.brandData.assets.logos.length} logo(s), ` +
          `${result.brandData.assets.examples.total} example(s)`,
      );
      return;
    }

    if (command === "sync") {
      const outDir = flags.out || process.cwd();
      const result = await runSync({
        outDir,
        packageDir: flags.package || null,
        universalDir: flags.universal || null,
      });
      console.log(
        `Synced "${result.brandData.overview.title}" -> ${result.generatedDir}\n` +
          `  - ${result.brandData.packageMeta.nodeCount} brand nodes` +
          (result.brandData.packageMeta.universalNodeCount > 0
            ? ` + ${result.brandData.packageMeta.universalNodeCount} universal nodes`
            : "") +
          `\n  - theme/ untouched`,
      );
      return;
    }

    if (command === "serve") {
      const outDir = flags.out || process.cwd();
      const port = Number(flags.port || 4173);
      const { url } = await startServer({ outDir, port });
      console.log(`Serving ${path.resolve(outDir)} at ${url}`);
      console.log("Press Ctrl+C to stop.");
      return;
    }

    throw new Error(`Unknown command "${command}". Run with --help for usage.`);
  } catch (err) {
    console.error(`ghost-site error: ${err.message}`);
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
