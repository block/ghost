# ghost site

Public thesis site, product docs, and development log for ghost. Astro renders
the site as static HTML and keeps the gather example as a small React island.
Base tokens and Tailwind setup live in `src/styles/base.css`.

The docs under `/docs/` teach a person what the installed skill teaches an
agent. Narrative pages are hand-written MDX. The CLI reference is generated
from the command manifest the built CLI exports
(`@design-intelligence/ghost/cli`), and the package format and embed API from the skill
bundle's `references/schema.md`, so build the CLI before the site.

## Run

```bash
pnpm --filter ghost-docs dev
```

Build and preview:

```bash
pnpm --filter ghost-docs build
pnpm --filter ghost-docs preview
```

GitHub Pages builds with `DEPLOY_BASE=/ghost/`.

## Add a docs page

Add `src/content/docs/<group>/<slug>.mdx`, where the group is `get-started`,
`concepts`, `guides`, or `examples`. The page is served at
`/docs/<group>/<slug>/`, and the margin and the prev/next links pick it up.

```yaml
---
title: lowercase page title
for: The situation a reader is in when this page helps.
order: 3
covers: ["references/nodes.md"]
---
```

`order` sorts the page within its group. `covers` lists the skill-bundle files,
relative to `packages/ghost/src/skill-bundle/`, whose content the page teaches.
`pnpm check:docs-coverage` fails when `SKILL.md` or a file in `references/` is
covered by no page, or when a page covers a file that does not exist. Write
links as root-relative paths such as `/docs/concepts/nodes/`; the build adds
the deploy base. Excerpts from Alder use `<Excerpt path="..." />`, which fails
the build when the file is gone.

## Write a log entry

Add `src/content/log/YYYY-MM-DD-slug.mdx` with exactly these fields:

```yaml
---
title: what changed
date: YYYY-MM-DD
summary: one sentence for the index and feed.
---
```

The log is a development record. State what materially changed and why. Do not
turn an entry into product documentation or a speculative roadmap. Preview the
entry locally, then run `pnpm check:terminology` from the repository root.
