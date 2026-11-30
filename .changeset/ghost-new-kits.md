---
"@design-intelligence/ghost": patch
---

`ghost new` picks up a kit, a template that already holds a package in `.ghost/`: without `--packet` it uses the kit's own packet, a given `--packet` replaces it, and `AGENTS.md` keeps a single package block.
