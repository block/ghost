---
name: schema
description: >-
  The ghost package contract: layout, manifest, nodes, materials, checks, and
  command behavior.
---

# ghost Package Reference

```text
.ghost/
  manifest.yml        ghost.package/v1: schema, id, optional cover
  brand.md            the cover: universal guidance, authority rules if any
  <kind>.<slug>.md    a node: `for` in frontmatter, guidance in the body
  <slug>.md           a node with no kind
  materials/          plain files the prose names: values, examples, fonts, images
  checks/             review prose; never pulled
```

Reserved at the root: `manifest.yml`, `materials/`, and `checks/`. Every other
`*.md` is a node. The corpus is flat: no hierarchy, inheritance, or edges.

## Manifest

`manifest.yml` declares `schema`, `id`, and optionally `cover`. `cover` is a
node id, `brand` by convention. `ghost gather` excludes it from the menu; every
`ghost pull` includes it before selected guidance.

`ghost validate` reports a missing referenced cover as an error, an undeclared
cover as a warning, a cover body over 1500 bytes as a warning, and a cover
without an exact `## If no guidance applies` section as a warning. That section
tells the agent when to continue and when to ask about uncovered decisions.

## Identity and kinds

A node's id is its filename minus `.md`; its kind is the first dotted filename
segment (`foundation.type.md` has kind `foundation`). A bare filename has no
kind. The prefix is a naming convention only; nothing declares kinds. Anything
that says which kind wins when guidance conflicts belongs in the cover.

The starter prefixes are `standard` (shared guidance, each rule an Obligation
or a replaceable Default), `foundation` (the brand's load-bearing decisions),
and `context` (what bends in a named situation). A package may use any
prefixes. `ghost validate` warns (`kind-near-miss`) when a prefix used by
exactly one node is a near-miss of a prefix several nodes share, a likely typo.

## Nodes

```markdown
---
for: Placing, sizing, or choosing a logo lockup or glyph.
---

Use the full lockup when recognition matters. Open `materials/logo-lockups.svg`
before placing it; copy the file, do not redraw it.
```

- `for` is required and is the only frontmatter key. A missing or blank `for`,
  or any other key, is a schema error: `ghost validate` fails, and `ghost
  gather` and `ghost pull` skip the node and report it.
- `for` is the situation or activity the guidance is for, never an audience.
  `ghost gather` shows it in the menu.
- Prose names files by package path, `materials/values.css`, or by folder,
  `materials/fonts/`. The sentence that names a file says what it is and when to
  open it. That sentence is the whole link; no list of files exists anywhere.
- External resources, such as a Figma library, a repo, or an MCP server, are
  named in prose. Hosts reach them through their own connections.
- Each fact is stated once. Prose names a data file and never restates its
  values. Bans live in checks, never in pulled prose.

## Materials

`materials/` holds plain files: values, examples, fonts, images. For web
vessels the conventional values file is `materials/values.css`: CSS custom
properties only, with fonts and assets referenced by relative `url()`. A
vessel links it directly at `.ghost/materials/values.css`; that path is the
whole contract between a packet and a vessel. ghost does not validate it: a
packet without the file still copies, and the vessel's own lint fails on the
link. ghost never generates, maps, or converts brand files.

`ghost validate` checks both directions:

- Every `materials/` path a node names exists in the package; otherwise error
  `material-missing`.
- Every file under `materials/` is named by some node, directly or by its
  folder; otherwise warning `material-unnamed`. The bare `materials/` root does
  not name its files.

## Checks

Checks live under `.ghost/checks/*.md` and are never gathered or pulled:

```markdown
---
name: logo-clearspace-holds
description: Logo usage preserves clearspace and lockup integrity.
severity: medium
references:
  - asset.logo
---

Grade whether the change preserves the logo guidance in `asset.logo`.
```

`references` contains node ids with optional heading anchors. Check bodies are
review instructions for the host agent. ghost validates and transports checks;
it does not grade them.

## Command behavior

- `ghost init` writes the starter package to `.ghost/`, or to the exact
  directory `--package` names: the manifest, a `.gitignore` for `.events`, a
  `brand.md` cover, `standard.model-defaults`, foundation nodes, a
  conversation context node, and `materials/` with `values.css` and two
  example pages. Every answer in it is provisional. If any starter file
  already exists it writes nothing and exits 2; `--force` overwrites. It takes
  no positional arguments. `--with checks` then adds `checks/` as `ghost
  checks init` does, skipping files that already exist.
- `ghost validate [file]` checks the package against the format rules for the
  manifest and cover, node frontmatter, named `materials/` paths, check shape
  and references, and kind-prefix near misses. A check
  reference to a node that does not exist is a warning. It prints one line
  per issue with its severity and rule id, then the counts; `--format json`
  emits the report. It exits 1 when there is any error and 0 otherwise, so
  warnings never fail it. Given a file instead of a directory, it checks that
  one file by kind: a manifest, a check, or a node.
- `ghost new <dir> --vessel <src> [--packet <src>]` prepares a workspace. A
  vessel is the environment the work happens in, such as an HTML page with
  its lint, and says nothing about the brand.
  A source is a local directory or a git URL with an optional `#ref`,
  `#ref:path`, or `#:path`; the ref is a branch, a tag, or a commit id, and
  the path is a directory in the repository. A packet source may hold its
  package at the root or in `.ghost/`. A vessel that holds a package in
  `.ghost/` is inhabited: a brand's environment and packet kept together.
  With no `--packet`, an inhabited vessel's own packet is used; otherwise the
  packet defaults to the package resolved from the current directory. A
  given `--packet` replaces a vessel's packet, so a workspace always holds
  one.
  It refuses a non-empty `<dir>`, a `<dir>` inside a local source, and a
  source holding a symlink, and validates the packet before writing
  anything. A vessel copies its whole directory except `.ghost/` and
  `ghost.json`, so a vessel keeps its own documentation outside that
  directory. From a git work tree a source copies what git keeps: tracked
  files and untracked files that are not ignored. Outside git it copies
  every file except `.git/`, `node_modules/` and `.DS_Store`. The packet goes
  into `.ghost/` without `.events`.
  `ghost.json` records `vessel` and `packet`, each with `source` (a git
  URL without credentials, or a local directory relative to the workspace),
  optional `ref` and `path`, and a `commit` when the copied files match
  that commit, otherwise a `sha256:` `digest` of them. The packet also
  records its `id`, and an inhabited vessel's packet records the vessel's source with
  `path` ending in `.ghost`. `AGENTS.md` ends with one block between
  `<!-- ghost -->` and `<!-- /ghost -->`, replacing a block an earlier
  `ghost new` wrote; `.gitignore` lists `.ghost/.events`. The result is
  committed as a baseline so `ghost review` sees only the agent's work. It
  runs no vessel scripts, git hooks or git fsmonitor, and installs
  nothing.
- `ghost gather <ask>` emits the complete menu: one entry per node with its id,
  kind, and `for`, grouped by filename prefix, never filtered or ranked, plus
  one instruction line telling the agent to pull every node whose situation
  applies and to run bare `ghost pull` for the cover when none apply. Checks
  stay absent. Loading failures appear in Markdown and JSON; an incomplete menu
  never means the package has no applicable guidance. `--format json` emits
  `{ kind: "menu", diagnostics, ask?, instruction, nodes: [{id, kind?, for?}] }`.
- `ghost pull [id…]` emits the cover, then the selected node bodies in the
  order asked, in one block. It is read-only and idempotent and never reads
  `materials/`. It appends the selection to `.ghost/.events`. In a workspace
  with `ghost.json`, gather and pull events also carry the packet's `id` and
  its `commit` or `digest`. When nothing applies, the cover's own `## If no
  guidance applies` section says what to do; ghost adds no text of its own.
- `ghost review` reads a diff and emits an advisory packet: touched files,
  every check with its referenced node prose as baseline, any nodes the host
  names with `--node <id>`, and the diff. Repeated baselines point to prose
  already included in the packet. Repeat `--node` to add several IDs, including
  the cover. The cover is not added automatically. Unknown IDs stop review with
  exit 2; duplicates are ignored in first-request order. The flag accepts node
  IDs rather than paths to node files, globs, or heading references. Running
  linters is the vessel's job.
- `ghost stats` summarizes local gather and pull events.
- `ghost skill check` compares an installed `SKILL.md` and `references/` with
  this CLI's bundle. It uses install's `--agent` and `--dest` resolution,
  prints the target, and never writes. Exit 0 means a match, 1 means missing or
  differing files, and 2 means invalid arguments. A match does not establish
  which instructions an active host session has loaded.

### Loading diagnostics

Gather and pull expose excluded guidance as `diagnostics` records with `file`
and `message`. Review includes excluded checks in that list as well.
These describe loading failures, not a full validation pass. Invalid checks do
not enter generation packets.

Partial results retain their normal success status and show the exclusions.
Run `ghost validate` to diagnose the package before claiming complete grounding.
Unreadable directories fail rather than appearing empty. A missing checks
directory remains normal.

## Embed API

`@design-intelligence/ghost/embed` is the model-free host surface:
`loadGhostSnapshot`, `gatherGhostPackage`, `pullGhostNodes`, and
`stampGhostEvent`.
