---
"@design-intelligence/ghost": minor
---

Breaking: the CLI drops commands and flags nothing used. `ghost manifest` is gone; read the command manifest from `buildCliManifest(buildCli(), "ghost")` in `@design-intelligence/ghost/cli`, which now lists commands in help order. `ghost checks init` is gone: the starter package holds the `median-tells` and `starter-holds` checks with the nodes they reference, and `ghost review` no longer requires `.ghost/checks/`; it stops only when the package has no checks and no `--node` is given. `ghost validate` takes no file argument; pass `--package <dir>`, and its human format is now `--format text`. `gather` and `pull` drop `--run` and `GHOST_RUN_ID`, events no longer carry `run`, and `ghost stats` drops its sequence observations. `new` drops `--format`. `ghost stats` moves to the advanced help, and every command's help text is rewritten from one source.
