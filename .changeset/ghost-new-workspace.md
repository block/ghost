---
"@design-intelligence/ghost": minor
---

Add `ghost new <dir> --vessel <src> [--package <src>]`, which prepares a workspace from a vessel (the environment the agent works in) and a ghost package. A source is a local directory or a git URL with an optional `#ref`, `#ref:path`, or `#:path`; the ref may be a branch, a tag, or a commit id. It copies both (from a git work tree, only what git keeps: tracked files and untracked files that are not ignored), ends `AGENTS.md` with one marked package block, ignores `.ghost/.events`, and commits a baseline. A vessel that already holds a package in `.ghost/` is inhabited: its own package is used unless `--package` replaces it. With neither, the workspace gets the starter package. The starter states its guidance positively and its `starter-holds` check leaves raw colors and font sizes to vessel linters.
