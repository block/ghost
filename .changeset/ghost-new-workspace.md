---
"@design-intelligence/ghost": minor
---

Add `ghost new <dir> --template <src> [--packet <src>]`, which prepares a workspace from a template and a ghost package: it copies both, records their sources and versions in `ghost.json`, adds a package block to `AGENTS.md`, and commits a baseline. Gather and pull events in such a workspace carry the packet version. The `ghost init` starter states its guidance positively and its `starter-holds` check leaves raw colors and font sizes to template linters.
