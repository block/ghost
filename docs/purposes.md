# Architecture: What ghost Packages Are For

> **Audience: ghost maintainers and contributors.** This is the internal model
> doc. It defends the boundary between the `.ghost/` package and the consumers
> that read it. It is not an onboarding guide and it assumes the full vocabulary
> (projection, leak, corpus, cover).

ghost has one artifact, the `.ghost/` package, and several consumers
that read it. This page exists to keep them honest.

## The rule

> A consumer may read the package through any **projection** it likes. A
> consumer may **not** change the shape of the package to suit itself.

The package is a deliberately dumb source of truth. It does not know who is
asking. Every purpose lives in the projection, not in hidden routing logic.

The test for any feature that "feels bundled":

> Does serving this purpose require changing the *shape* of the package: the
> flat corpus, node frontmatter, filename-kind convention, `materials/`, or
> checks reservation?
> - **No** then it is a projection. Fine. Keep it out of the model.
> - **Yes** then that is a leak. Write it down below and fix the boundary.

## The model

The package is a **flat corpus of prose nodes**. A node is a markdown file, its
id is its filename with `.md` dropped (`principle.density.md` is
`principle.density`), its kind is the filename prefix before the first dot, and a
bare name (`voice.md`) is uncategorized. The prefix is a naming convention;
nothing declares kinds. There is no graph: no hierarchy, no inheritance, no edges. Nesting
into folders is a browsing convenience only.

| Part | Job |
| --- | --- |
| `manifest.yml` | Schema version, package id, and optional cover; the package's anchor. |
| `brand.md` | The cover: universal guidance and authority rules, if any. Every `ghost pull` includes it. |
| Prose nodes (`<kind>.<slug>.md`, `<slug>.md`) | Durable brand guidance; each body answers why (the stance), with what (the files it names), or how it is assembled (the patterns). Altitude lives in prose; narrower guidance names its condition. |
| Node frontmatter | `for` only: the situation or activity the guidance is for. |
| `materials/` | Plain files the prose names: values, examples, fonts, images. The sentence that names a file says what it is and when to open it; that sentence is the whole link. |
| `checks/` | Review prose binding to nodes with `references`. Never pulled and never generation input. |

One resolution mechanism, read-only:

- **The menu.** `ghost gather` emits every node's id, kind, and `for`, grouped
  by filename prefix. The agent reads the ask against the `for` lines and pulls
  every node whose stated situation applies. ghost does no NLP and no
  selection.

`ghost gather` excludes the cover from the menu; every `ghost pull` includes it
before selected guidance. When nothing applies, the cover's own
`## If no guidance applies` section says what to do.

Checks are **not** nodes and are **never gathered**. They live in `checks/`,
bind to the prose they enforce via `references`, and are consumed only by
feedback projections such as `ghost review`.

Two rules keep the reservation honest:

- **The reserved list is closed.** `manifest.yml`, `materials/`, `checks/`.
  A new root entry ships only with an intentional schema change.
- **Files are named in prose, not described in data.** Values, logos, fonts,
  and examples live under `materials/`. The node prose says what each file is
  and when to open it; no list of files exists anywhere. External resources are
  named in prose and reached through the host's own connections.

## The consumers

| Consumer | CLI surface | Projection it needs | Reads | Changes the model? |
| --- | --- | --- | --- | --- |
| **Authoring** | `ghost init`, `ghost validate`, `ghost checks init` | The raw nodes, files, and checks for a human or agent writing the guidance. | the package | **No**, this is the model. |
| **Generation** | `ghost gather [ask…]`, `ghost pull [ids…]` | The flat selectable menu, then the cover plus selected node bodies. A pull never reads `materials/`. | nodes only | **No** if selection stays with the agent and checks stay invisible. |
| **Local signal** | `ghost stats` | The gitignored event tape (`.ghost/.events`) written by `gather` and `pull`, used to tune contexts and menu ergonomics. | event ids and miss suggestions | **No**, observability must not become ranking, memory, or canonical state. |
| **Diff review** | `ghost review` | Touched files, every check with its referenced prose, nodes the host names with `--node`, and the diff. | nodes, checks, diff | **No** if checks bind by `references` and are not gathered. |

## Known leaks

1. **Retrieval needs pushed into the shape.** When selection feels imprecise, the
   temptation is to encode routing in data: proliferating filename kinds until
   they become destinations, or hard-coding routing in the cover.
   *Fix: `for` is the retrieval payload; sharpen `for` payloads, show the
   menu, let the agent pick.*

2. **Filing by destination.** A node authored as `for-emails.md` smuggles a
   routing model into the corpus. Conditions belong in prose as situations, not
   filename buckets.

3. **Guidance smuggled into `materials/`.** A file that starts carrying roles,
   rules, or a restatement of what the prose says becomes a second source of
   truth.
   *Fix: keep roles, rules, and meaning in the node body; a data file holds
   values only, and the prose names it without restating them.*

4. **Checks becoming generation input.** Checks are feedback assertions. If they
   appear in `gather`, the model starts writing to the test and the review
   signal collapses.
   *Fix: `checks/` is reserved and never loaded as nodes.*

5. **Checks routing by anything other than `references`.** Filtering checks by
   kind, folder, or implicit corpus convention leaks governance policy into the
   artifact.
   *Fix: a check says what prose it enforces via explicit node references.*

6. **A consumer demanding structure back.** Any consumer that wants edges,
   hierarchy, inheritance, or a precomputed slice is asking the corpus to do the
   projection's job.
   *Fix: the consumer builds its projection at read time; the corpus stays flat.*

## What we are NOT doing

- **Not** reintroducing a graph: no hierarchy, inheritance, or cross-node edges.
- **Not** adding a selection engine inside the artifact; the agent selects
  against contexts.
- **Not** letting checks become generation input.
- **Not** letting `materials/` become an asset metadata schema or a place for guidance.
- **Not** giving any consumer write access to the shape of the corpus.

## One line

The flat corpus is how brand guidance is **stored and owned**; the `gather`
menu is how context is **selected**; checks are how review is
**grounded**. One model, many projections, and the model never bends to serve a
projection.
