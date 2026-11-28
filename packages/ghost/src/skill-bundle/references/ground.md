---
name: ground
description: Ground before generating by gathering, selecting, pulling, and opening named files.
---

# Recipe: Ground Before Generating

Use this before writing UI, copy, email, review text, or any other output that
should be shaped by a ghost package.

## Gather and select

Run `ghost gather <ask>` with the real task, not a generic label. Read the
supplied guidance, then check every node in the menu. Pull every
id whose `for` line fits the task. Skip clear non-matches; topic
overlap alone is not enough. 
If the output reports excluded guidance, do not interpret it as silence. Run
`ghost validate` against the same package, resolve the reported failures, or
state the grounding gap before continuing provisionally.

The cover is not in this menu because every pull includes it automatically. If
nothing in the list applies, run bare `ghost pull` for the cover and uncovered-
guidance policy.

## Pull and open

Run `ghost pull <id> [<id>…]`. Use the returned guidance directly instead of
rewriting it into a brief or checklist. A pull never opens `materials/`. Open the files the guidance names, when the
sentence that names them says to, before generating; [making.md](making.md)
covers unavailable files.

`ghost pull` records the selected ids. After compaction or a session handoff,
re-run it with the same ids to restore the cover and selected guidance.

Then make the requested artifact. When a named file is a matching starting
structure, begin from it and fill it with task content.
