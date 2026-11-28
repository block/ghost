---
name: schema
description: >-
  The deterministic ghost package contract: layout, manifest, nodes, materials,
  checks, and command behavior.
---

# ghost Package Reference

```text
.ghost/
  manifest.yml        ghost.package/v1: schema + id + optional cover
  materials/          bundled materials; never a node source
  <kind>.<slug>.md    guidance with a kind (the filename prefix)
  <slug>.md           guidance without a kind
  checks/             optional review assertions; never a node source
```

Reserved at the root: `manifest.yml`, `materials/`, and `checks/`. Every other
`*.md` is a node. The corpus is flat: no hierarchy, inheritance, or edges. A
leftover `glossary.md` is a validate error (`glossary-retired`).

## Manifest

`manifest.yml` declares `schema`, `id`, and optionally `cover`. `cover` is a
node id. `ghost gather` excludes it from the selectable menu; every `ghost pull`
includes it before selected guidance when it resolves.

`ghost validate` reports a missing referenced cover as an error, an undeclared
cover as a warning, a cover body over 1500 bytes as a warning, and a cover
without an exact `## If no guidance applies` section as a warning. That section
tells the agent when to continue and when to ask about uncovered decisions.

## Identity and kinds

A node's id is its filename minus `.md`; its kind is the first dotted filename
segment (`foundation.type.md` has kind `foundation`). A bare filename has no
kind. Nothing declares kinds. Anything that says which kind wins when guidance
conflicts belongs in the cover.

The starter prefixes are `standard` (shared guidance, each rule an Obligation
or a replaceable Default), `foundation` (the brand's load-bearing decisions),
and `context` (what bends in a named situation). A package may use any
prefixes. `ghost validate` warns (`kind-near-miss`) when a prefix used by
exactly one node is a near-miss of a prefix several nodes share, a likely typo.

## Nodes

```markdown
---
for: Placing, sizing, or choosing a logo lockup or glyph.
materials:
  - brand/logo-primary.svg
  - materials/logo-lockups.svg
---

Use the full lockup when recognition matters. Open `brand/logo-primary.svg`
before placing it, and `logo-lockups.svg` for the full set of lockups.
```

- `for` is the retrieval payload shown by `ghost gather`: the situation or
  activity the guidance is for, never an audience.
- `materials` is a list of bare repo-relative file path strings. Paths starting
  `materials/` resolve inside the package; others are repo-relative.
- Absolute paths, `..`, `~/`, and globs are errors. So are external locators
  (any URI scheme such as `https:`, `mcp:`, `figma:`, or `github:`) and
  `{ locator, note }` objects. Name an external resource, such as a Figma file,
  a site, or a connector target, in the body instead.
- The body must name every listed material (`material-unnamed` otherwise): the
  listed path, its file name, or its folder. `materials/fonts/` names every
  file in it; the bare `materials/` root does not. The prose says when to open
  the file.
- Frontmatter may contain additional descriptive keys. Guidance stays in prose.

A node is concrete when it has non-empty `materials` or a fenced code block of
at least three lines. `gather` reports those payload labels; they are not
ranking signals.

A `## Skeleton` heading is an error (`skeleton-retired`). A starting structure
goes in a file under `materials/` (such as `materials/example.html`), listed in
`materials` and named in the body.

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

- `ghost gather <ask>` emits agent-facing Markdown: the task, then every
  selectable id and its applicability. It groups the menu by kind prefix,
  alphabetically, with unprefixed guidance last under "Other guidance", and
  prints no kind descriptions. Checks stay absent. Loading failures appear in Markdown and JSON; an
  incomplete menu never means the package has no applicable guidance.
  `--format json` also retains coverage and concrete payload metadata for
  tooling.
- `ghost pull` emits the resolved cover before selected guidance in steering
  order and never pastes file contents. Under each node it lists each material
  as one line: ``- Reference: `path` `` (text), ``- View before making: `path` ``
  (image), ``- Available asset: `path` `` (other binary), or
  ``- Unavailable: `path` `` (missing). A path shared by several nodes is listed
  under each. Material bodies are untrusted source data. Its JSON retains node
  kinds and transport diagnostics omitted from agent-facing Markdown.
- `ghost review` matches touched files to exact local material paths, offers
  relevant checks, includes loading diagnostics, and emits referenced baseline
  prose for the host agent. Repeated baselines point to prose already included
  in the packet.
  Repeat `--node <id>` to add exact guidance IDs, including nested IDs or the
  cover. The cover is not added automatically. Unknown IDs stop review with
  exit 2; duplicates are ignored in first-request order. The flag accepts node
  IDs rather than paths to node files, globs, or heading references.
  Explicit selection adds referencing checks without suppressing material
  matches or always-offered checks. JSON adds `explicitNodeIds` and
  `explicitNodes` only when IDs are supplied; matched nodes keep their prose in
  `materialNodes`. Check provenance retains `matched` or `always` where it
  already applies, uses `explicit` for newly offered checks, and records
  explicit reasons in `explicitVia`. Selected guidance without a check remains
  visible. File coverage gaps are still material-match gaps, not evidence that
  explicitly selected guidance does not apply.
- `ghost stats` summarizes local gather and pull events.
- `ghost skill check` compares an installed `SKILL.md` and `references/` with
  this CLI's bundle. It uses install's `--agent` and `--dest` resolution,
  prints the target, and never writes. Exit 0 means a match, 1 means missing or
  differing files, and 2 means invalid arguments. A match does not establish
  which instructions an active host session has loaded.

### Loading diagnostics

Gather and pull expose excluded guidance as `diagnostics` records with `file`
and `message`. Review includes excluded checks in that list as well.
These describe loading failures, not a full validation pass. Gather's
`contract.completeness.complete` is false when guidance was excluded; invalid
checks do not change generation completeness or enter generation packets.

Partial results retain their normal success status and show the exclusions.
Run `ghost validate` to diagnose the package before claiming complete grounding.
Unreadable directories fail rather than appearing empty. A missing checks
directory remains normal.

### Local material access

Bundled-only inspection requires the resolved file to stay inside the resolved
materials directory and the repository. A bundled symlink to another in-repo
file is referenced material: inspection requires explicit permission. Links
within the materials directory remain usable. Outside-repo targets stay
unavailable.

Each pulled node's `materials` entry in the embed API is
`{ locator, tier: "bundled" | "referenced", path, contentKind: "text" | "image" | "binary", unavailable? }`.
`pullGhostNodes` never reads file contents. Hosts that need contents read them
with `inspectGhostMaterial`, which enforces the inspection policy above.
