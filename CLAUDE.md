# ghost

Agents now do the making — screens, emails, empty states, sentences. What they
cannot reliably preserve is the brand behind that work: the stance, the
density, the restraint, the trust moves, and the choices that make an output
feel intentional. An agent holds nothing it isn't handed.

ghost hands it the brand as a portable steering packet: a repo-local `.ghost/`
package, a flat corpus of prose nodes read before anything is made. The public npm shape is one package,
`@design-intelligence/ghost`, with one user-facing bin, `ghost`. The CLI
validates the corpus, emits the guidance menu, pulls selected nodes, records
local selection events, and assembles advisory review packets from checks. Optional
review checks attach under `.ghost/checks/`. The host agent does all
selection and interpretive BYOA work through the installed `ghost` skill.

## Build & Run

```bash
pnpm install          # install dependencies (pnpm 10+, Node 20.19+ or 22.12+)
pnpm build            # build the public ghost package
pnpm test             # vitest across packages
pnpm check            # biome, typecheck, file-size, package checks
pnpm run quality:all  # complete local and release gate
```

Run the public CLI after building:

```bash
node packages/ghost/dist/bin.js <command>
pnpm --filter @design-intelligence/ghost exec ghost <command>
```

## Architecture

ghost is **BYOA (bring your own agent)**. Claude Code, Codex, Cursor, Goose, or
another host agent reads, decides, and writes. ghost grounds that work with a
deterministic CLI and an interpretive skill bundle. The CLI does repeatable work
with no LLM: schema and node validation, materials/ path checks, check
validation, a flat gather menu, selected-node pulls, local stats summaries, and
review packet assembly. The skill teaches the agent how to author and consume
the brand guidance.

The canonical root `.ghost/` package is a flat set of prose nodes, plain
files the prose names, and optional checks:

```text
manifest.yml          # schema, id, optional cover
brand.md              # the cover: universal guidance, authority rules if any
<kind>.<slug>.md      # a node: `for` in frontmatter, guidance in the body (principle.density.md)
<slug>.md             # a node with no kind (voice.md)
materials/            # plain files the prose names: values, examples, fonts, images
checks/               # review prose; never pulled
```

The **corpus is flat**. A node is a markdown file: a `for` line in
frontmatter (the situation or activity the guidance is for) and brand guidance
in the prose body. Nothing else goes in frontmatter. A node's identity is its
filename minus `.md`; its kind is the filename prefix before the first dot, a
naming convention only, with no declaration of kinds. There is no hierarchy, no
inheritance, no edges; nesting into folders is a browsing convenience only.

Prose names files by package path: `materials/values.css`, or a folder,
`materials/fonts/`. The sentence that names a file says what it is and when to
open it. That sentence is the whole link; there is no list of files anywhere.
External resources (a Figma library, a repo, an MCP server) are named in prose;
hosts reach them through their own connections. Each fact is stated once: prose
names a data file and never restates its values. Bans live in checks, never in
pulled prose. For web templates the conventional values file is
`materials/values.css`: CSS custom properties only, with fonts and assets
referenced by relative `url()`. A template links it directly; ghost never
generates, maps, or converts brand files.

While drafting a body, ask three questions of every node (drafting prompts,
never fields): **why** (the stance), **with what** (the files and pointers to
implementation or assets the agent can open), and **how it is assembled** (the
patterns that make the output feel intentional).

Altitude lives in the prose: universal guidance is stated plainly; narrower
guidance names its **condition**, the situation it applies in, never a filing
destination. `ghost gather` emits the complete menu (every node's id, kind, and
`for`, grouped by filename prefix, never filtered or ranked); the agent pulls
every node whose stated situation applies to the actual task. `ghost pull`
emits the cover, then the selected node bodies, and never reads `materials/`.
`ghost review` reads a diff and emits an advisory packet of touched files,
checks with their referenced prose, and the diff, for the host agent to judge.

**Checks** (`.ghost/checks/*.md`) are optional review assertions that declare
`references` to guidance node ids (with optional heading anchors) and prose
instructions for the reviewing agent. Checks are feed-back only and never leak
into generation context. Scaffold them with `ghost checks init` or `ghost init
--with checks`. Ordinary Git review is the approval boundary for guidance
edits and checks.

## Packages

| Package | Published? | Description |
| --- | --- | --- |
| `packages/ghost` | yes: `@design-intelligence/ghost` | The public package. Ships the `ghost` CLI, node authoring, corpus validation, gather/pull/stats, review packet assembly, and the unified skill bundle. Shared runtime lives in `packages/ghost/src/ghost-core`. |
| `packages/vessel-react` | no | A standalone shadcn component registry and reference component system: the opinionated default reference body. Design-system-agnostic; nothing in ghost requires it. |
| `packages/template-html` | no | The HTML template for `ghost new`, in `template/`: an empty page linking `.ghost/materials/values.css`, `AGENTS.md` (imported by a one-line `CLAUDE.md`), and a lint that checks linked `.ghost/` paths and runs stylelint. |
| `packages/vessel-light` | no | Vessel's design language as a portable `.ghost/` package for agents writing raw HTML/CSS. No build, no dependencies. |
| `packages/context-control` | no | Selection evaluation bench: measures whether agents choose applicable guidance from the complete menu. |
| `packages/steering-control` | no | Before/after evaluation harness: measures what handing an agent a `.ghost` package buys, as a deterministic `report.html`. |
| `apps/docs` | no | Public thesis site and development log. |

## CLI Commands

Core workflow:

| Command | Description |
| --- | --- |
| `ghost init` | Scaffold `.ghost/` with the starter package: manifest, a `brand.md` cover, foundation nodes, context nodes, `standard.model-defaults`, `materials/values.css`, `materials/example.html`, and `materials/conversation.html`. `--body vessel-light` installs a full inhabited package instead. `--with checks` also adds the checks directory. |
| `ghost new <dir> --template <src>` | Prepare a workspace: copy a template and the packet (into `.ghost/`), record both in `ghost.json`, append a package block to `AGENTS.md`, and commit a baseline. Sources are local directories or git URLs with an optional `#ref:path`. A template that already holds `.ghost/` is a kit; its own packet is used unless `--packet` is given. |
| `ghost checks init` | Scaffold `.ghost/checks/` with an example review assertion. |
| `ghost validate` | Validate the package: manifest and node shape (frontmatter is `for` only), that every `materials/` path the prose names exists and every file under `materials/` is named, check references, near-miss kind prefixes, and the cover. |
| `ghost gather [ask…]` | Emit the complete menu (id, kind, `for` per node) so the agent can pull applicable nodes. |
| `ghost pull <id> [<id>…]` | Emit the cover and selected nodes' bodies; append the selection to the local `.ghost/.events` tape. |
| `ghost review` | Emit an advisory review packet for a diff: touched files, checks with referenced prose, nodes named with `--node`, and the diff (requires `.ghost/checks/`). |
| `ghost stats` | Summarize local gather/pull events from `.ghost/.events`. |
| `ghost skill install` | Install the unified `ghost` skill bundle. |

Advanced/maintenance:

| Command | Description |
| --- | --- |
| `ghost manifest` | Emit a self-describing JSON manifest of every command and flag. |

## Public Exports

- `@design-intelligence/ghost` for the common package and embedded-host operations.
- `@design-intelligence/ghost/package` for package initialization, loading, validation, and resolution.
- `@design-intelligence/ghost/embed` for model-free host integration with `loadGhostSnapshot`, `gatherGhostPackage`, `pullGhostNodes`, and `stampGhostEvent`.
- `@design-intelligence/ghost/core` for lower-level schemas, parsers, and types.
- `@design-intelligence/ghost/cli` for `buildCli()` and command discovery.

## Environment Variables

No API key is required to run ghost. Optional variables:

- `GHOST_PACKAGE_DIR` selects a custom package directory (or pass `--package`).

Each CLI auto-loads `.env` and `.env.local` from the working directory.

## Releasing & Changesets

`@design-intelligence/ghost` is the only public package. Private packages
are ignored by Changesets.

When an agent completes a user-visible change to the public package, write a
changeset file instead of asking the user to run `pnpm changeset`:

```markdown
---
"@design-intelligence/ghost": patch
---

One sentence, user-facing, present tense.
```

Use `patch` for fixes and docs. During the 0.x preview, use `minor` for
additions and clearly labeled breaking changes. Reserve `major` for the 1.0
release.

## Conventions

- Shipped prose is plain, precise, restrained, and product-minded. When
  completeness and compactness compete, compactness wins; link out for depth.
  Concrete over aspirational: name the decision the guidance forces, not the value
  it serves. Teach terms by worked example before defining them. No em dashes,
  no brand-deck filler, no exclamation points. `scripts/check-terminology.mjs`
  enforces the retired-vocabulary list; run `pnpm check:terminology` before
  pushing, and when renaming a concept, retire the old word everywhere in the
  same change and add it to the forbidden list.
- Keep publishable runtime code self-contained in `packages/ghost`; no
  `workspace:*` runtime dependencies in the packed public artifact.
- The canonical on-disk form is a flat `.ghost/` package: `manifest.yml` plus
  `brand.md` plus prose nodes (`<kind>.<slug>.md` or bare `<slug>.md`) plus
  a `materials/` directory of plain files the prose names and an optional
  `.ghost/checks/` directory. The corpus is flat; kinds come from filename
  prefixes, never from a separate declaration or a directory hierarchy.
- Skill recipes live in `packages/ghost/src/skill-bundle/references/`; install
  them with `ghost skill install`.
