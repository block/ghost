---
"@design-intelligence/ghost": minor
---

Breaking: `materials` takes local file paths only, every listed file must be named in the node body, and `ghost pull` lists material paths instead of pasting file contents. External locators (`https:`, `mcp:`, `figma:`, `github:`) and `{ locator, note }` entries fail validation; name those resources in the node body instead. `glossary.md` and `## Skeleton` sections are retired and fail validation: kinds are filename prefixes with no declaration, gather groups by prefix, and a starting structure moves to a file under `materials/`. `ghost pull --no-materials` and the embed `inlineMaterials` option are removed.
