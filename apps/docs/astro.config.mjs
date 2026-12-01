import { fileURLToPath } from "node:url";
import mdx from "@astrojs/mdx";
import react from "@astrojs/react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";
import { rehypeBaseLinks } from "./src/lib/rehype-base-links.mjs";

const base = process.env.DEPLOY_BASE ?? "/";

export default defineConfig({
  site: "https://block.github.io",
  base,
  integrations: [mdx(), react()],
  markdown: {
    syntaxHighlight: false,
    rehypePlugins: [[rehypeBaseLinks, { base }]],
  },
  vite: {
    plugins: [tailwindcss()],
    resolve: {
      alias: {
        "@": fileURLToPath(new URL("./src", import.meta.url)),
      },
    },
  },
});
