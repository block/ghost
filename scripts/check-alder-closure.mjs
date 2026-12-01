import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Closure contract for the Alder example's ghost materials:
// 1. Every token declared in values.css is consumed somewhere (or allowlisted).
// 2. Every class defined in primitives.css renders in at least one example.
// 3. Example <style> blocks bind tokens, never raw colors, shadows, or timing.
// 4. email.html's hex-transcription map stays in sync with values.css.
// 5. Every dotted id in a materials comment names a node in the package.

const MATERIALS_DIR = "examples/alder/.ghost/materials";
const EXAMPLE_DIR = join(MATERIALS_DIR, "examples");

// Declared inventory: the closed five-hue expression set is the brand answer;
// no register renders all five at once (see foundation.palette).
const TOKEN_ALLOWLIST = new Set([
  "--expression-3",
  "--expression-4",
  "--expression-5",
  // Policy tokens are consumed by prose and checks rather than CSS var().
  "--primary-budget",
  "--expression-budget-product",
  "--expression-budget-email",
  "--expression-budget-editorial",
  "--numeric-tabular",
]);

const tokensCss = readFileSync(join(MATERIALS_DIR, "values.css"), "utf8");
const primitivesCss = readFileSync(
  join(MATERIALS_DIR, "primitives.css"),
  "utf8",
);
const exampleFiles = readdirSync(EXAMPLE_DIR)
  .filter((name) => name.endsWith(".html"))
  .map((name) => ({
    name,
    content: readFileSync(join(EXAMPLE_DIR, name), "utf8"),
  }));

const failures = [];

// 1. Token closure.
const declared = new Set(
  [...tokensCss.matchAll(/^\s*(--[a-z0-9-]+)\s*:/gm)].map((m) => m[1]),
);
const consumed = new Set();
for (const source of [
  tokensCss,
  primitivesCss,
  ...exampleFiles.map((f) => f.content),
]) {
  for (const match of source.matchAll(/var\((--[a-z0-9-]+)/g)) {
    consumed.add(match[1]);
  }
}
for (const token of declared) {
  if (!consumed.has(token) && !TOKEN_ALLOWLIST.has(token)) {
    failures.push(
      `orphaned token: ${token} is declared in values.css but consumed nowhere`,
    );
  }
}
for (const token of consumed) {
  if (!declared.has(token)) {
    failures.push(
      `undeclared token: var(${token}) is consumed but not declared in values.css`,
    );
  }
}

// 2. Class closure: every primitive class appears in an example's class attribute.
const primitiveClasses = new Set(
  [...primitivesCss.matchAll(/\.([a-z][a-z0-9-]*)/g)].map((m) => m[1]),
);
const exampleClasses = new Set();
for (const { content } of exampleFiles) {
  for (const match of content.matchAll(/class="([^"]*)"/g)) {
    for (const cls of match[1].split(/\s+/)) {
      if (cls) exampleClasses.add(cls);
    }
  }
}
for (const cls of primitiveClasses) {
  if (!exampleClasses.has(cls)) {
    failures.push(
      `undemonstrated class: .${cls} is defined in primitives.css but used in no example`,
    );
  }
}

// 5. Node references: every dotted id in a materials comment names a node file.
const PACKAGE_DIR = join(MATERIALS_DIR, "..");
const nodeIds = new Set(
  readdirSync(PACKAGE_DIR)
    .filter((name) => name.endsWith(".md"))
    .map((name) => name.slice(0, -3)),
);
const FILE_EXTENSIONS = new Set(["css", "html", "md", "js", "json", "yml"]);
const commentSources = [
  { name: "values.css", content: tokensCss, comment: /\/\*([\s\S]*?)\*\//g },
  {
    name: "primitives.css",
    content: primitivesCss,
    comment: /\/\*([\s\S]*?)\*\//g,
  },
  ...exampleFiles.map(({ name, content }) => ({
    name,
    content,
    comment: /<!--([\s\S]*?)-->/g,
  })),
];
for (const { name, content, comment } of commentSources) {
  for (const [, text] of content.matchAll(comment)) {
    for (const [id, , suffix] of text.matchAll(
      /\b([a-z]+)\.([a-z][a-z0-9-]*[a-z0-9])\b(?!\.[a-z])/g,
    )) {
      if (FILE_EXTENSIONS.has(suffix) || nodeIds.has(id)) continue;
      failures.push(
        `unknown node: ${name} names ${id}, which is not a node in the package`,
      );
    }
  }
}

// 3. Example purity: no raw colors, shadows, or timing in example <style> blocks.
// Layout lengths (widths, paddings, insets) are task-specific scaffolding and exempt.
// email.html is exempt (inline table-layout medium); its transcription map is
// validated in check 4 instead.
const RAW_VALUE_PATTERNS = [
  { pattern: /#[0-9a-fA-F]{3,8}\b/, label: "raw hex color" },
  { pattern: /\brgba?\(/, label: "raw rgb() color" },
  { pattern: /\bhsla?\(/, label: "raw hsl() color" },
  {
    pattern: /\bbox-shadow\s*:\s*(?!var\()[^;n]/,
    label: "non-token box-shadow",
  },
  { pattern: /\bcubic-bezier\(/, label: "raw easing curve" },
  { pattern: /\b\d+(\.\d+)?m?s\b/, label: "raw duration" },
];
for (const { name, content } of exampleFiles) {
  if (name === "email.html") continue;
  const styleBlocks = [...content.matchAll(/<style>([\s\S]*?)<\/style>/g)].map(
    (m) => m[1],
  );
  for (const block of styleBlocks) {
    for (const { pattern, label } of RAW_VALUE_PATTERNS) {
      const match = block.match(pattern);
      if (match) {
        failures.push(
          `example purity: ${name} <style> contains ${label} (${match[0].trim()})`,
        );
      }
    }
  }
}

// 4. email.html transcription map: every "<value> = --token" comment pair must
// still match the token's declared value in values.css.
const email = exampleFiles.find((f) => f.name === "email.html");
if (email) {
  for (const match of email.content.matchAll(
    /(#[0-9a-fA-F]{3,8}|\d+px)\s*=\s*(--[a-z0-9-]+)/g,
  )) {
    const [, value, token] = match;
    const declaration = tokensCss.match(
      new RegExp(`^\\s*${token}\\s*:\\s*([^;]+);`, "m"),
    );
    if (!declaration) {
      failures.push(
        `email transcription: ${token} is mapped in email.html but not declared`,
      );
    } else if (declaration[1].trim().toLowerCase() !== value.toLowerCase()) {
      failures.push(
        `email transcription: email.html maps ${value} to ${token}, but values.css declares ${declaration[1].trim()}`,
      );
    }
  }
} else {
  failures.push("missing example: email.html not found");
}

if (failures.length > 0) {
  console.error("Alder closure check failed:\n");
  for (const failure of failures) {
    console.error(`  ✗ ${failure}`);
  }
  process.exit(1);
}

console.log(
  `Alder closure check passed: ${declared.size} tokens, ${primitiveClasses.size} primitive classes, ${exampleFiles.length} examples.`,
);
