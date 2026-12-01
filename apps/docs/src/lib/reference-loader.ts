import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Loader } from "astro/loaders";
import { loadCliCommands } from "./cli-reference";
import { repoRoot } from "./repo-root";
import { splitSchema } from "./schema-sections";

const SCHEMA = "packages/ghost/src/skill-bundle/references/schema.md";

// Renders the sections of schema.md through Astro's markdown pipeline:
// `package-format`, `embed-api`, and `behavior/<command>` per CLI command.
export function referenceLoader(): Loader {
  return {
    name: "ghost-reference",
    async load({ store, renderMarkdown, watcher }) {
      const path = join(repoRoot(), SCHEMA);
      const sync = async () => {
        const names = loadCliCommands().map((command) => command.name);
        const sections = splitSchema(readFileSync(path, "utf8"), names);
        const entries: [string, string][] = [
          ["package-format", sections.packageFormat],
          ["embed-api", sections.embedApi],
          ...Object.entries(sections.commandBehavior).map(
            ([name, body]): [string, string] => [`behavior/${name}`, body],
          ),
        ];
        store.clear();
        for (const [id, body] of entries) {
          store.set({
            id,
            data: {},
            body,
            rendered: await renderMarkdown(body),
          });
        }
      };
      await sync();
      watcher?.add(path);
      watcher?.on("change", (changed) => {
        if (changed === path) void sync();
      });
    },
  };
}
