---
"@design-intelligence/ghost": minor
---

Breaking: a node's frontmatter is `for` only, and prose names files by package path (`materials/values.css`). `ghost validate` checks that every named `materials/` path exists and warns on files no node names. `ghost gather` emits the menu with one selection instruction, `ghost pull` emits the cover and the selected bodies in the order asked, and `ghost review` offers every check with its referenced prose. The `materials` field, `glossary.md`, `## Skeleton`, `ghost pull --order`, the default fallback text, check `source`, and the embed `inspectGhostMaterial` export are gone; update packets to the new format.
