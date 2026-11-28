---
name: materials
description: Put plain files under materials/ and name them in prose so agents open the right file at the right moment.
---

# Recipe: Name Files In Prose

**Goal:** give the agent real files to imitate or emit against, so the intended
continuation is cheaper than the generic one, without turning the package into a
second implementation.

## What goes in `materials/`

Plain files the guidance relies on and the agent should open rather than
paraphrase:

| File | What it constrains | What it buys |
| --- | --- | --- |
| Values, such as `materials/values.css` | colors, sizes, durations, role names | stops plausible near-miss values |
| Starting structure, such as `materials/example.html` | opening layout | commits a structure before a generic one wins the first tokens |
| Fonts, images, logos | the assets themselves | stops substitutes and recreated path data |

Components, stories, and styles that already live in the repo stay where they
are. Prose names them by repo path.

## Name the file in the node that needs it

The sentence that names a file says what it is and when to open it. That
sentence is the whole link. No list of files exists anywhere.

```markdown
Use the full lockup when recognition matters. Open `materials/logo-lockups.svg`
before placing a logo; copy the file, do not redraw it.
```

- Name a file by its package path, `materials/values.css`, or a whole folder,
  `materials/fonts/`. The bare `materials/` root does not name its files.
- Name every file under `materials/` in some node. `ghost validate` warns
  (`material-unnamed`) on a file no node names, and errors (`material-missing`)
  on a named path that does not exist.
- A pull never opens `materials/`. A file the agent never opens contributes
  nothing, so anything that must not be missed belongs in prose.
- State each fact once. The node names `materials/values.css` and never
  restates its values.
- External resources, such as a Figma library, a repo, or an MCP server, are
  named in prose with when to consult them. Hosts reach them through their own
  connections.

## Values for web templates

The conventional file is `materials/values.css`: CSS custom properties only,
grouped by role, with fonts and assets referenced by relative `url()`. Lead with
a comment such as `/* style only with these custom properties; never hardcode
colors or timing. */`. A template links the file directly. ghost never
generates, maps, or converts brand files, so the file the agent reads is the
file the template ships.

Write each file in the syntax the agent will emit. If the agent reads a nested
JSON value but must write `var(--background)`, it reconstructs the mapping under
attention pressure, and near-miss names fill the gap. Avoid markdown token
tables for the same reason.

## Starting structures

A starting structure earns a file when the opening layout itself must be copied
verbatim. Write it in the target medium with real token or class names and
`{placeholders}` for task facts. Commit only enough structure to fix the shape.
The node that names it says which surface it opens, what to keep, and what
changes with the task. Name the file for the shape it shows, such as
`composition.form.html`.

## Copies drift

A file repeats decisions the prose makes. After changing guidance, sweep
`materials/` and checks for stranded names or literals. Delete any file whose
maintenance cost exceeds its steering value.

Absence can be the correct stance. A package that asks agents to compose fresh
from values may have no starting structures. Say why in the prose.

## Self-check

1. Where does the emitted value vocabulary live?
2. What commits the most composition-critical opening?
3. Does a node name each file, say what it is, and say when to open it?
4. Is each file in the syntax the agent will emit?
5. Which copy goes stale when the underlying decision changes?

## Never

- Never put guidance in a `materials/` file; guidance lives in node prose.
- Never restate a file's values in prose.
- Never duplicate component APIs in prose; name the source file instead.
