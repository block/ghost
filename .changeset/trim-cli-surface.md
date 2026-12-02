---
"@design-intelligence/ghost": minor
---

Breaking: the CLI drops commands and flags nothing used. `ghost manifest` is gone; read the command manifest from `buildCliManifest(buildCli(), "ghost")` in `@design-intelligence/ghost/cli`, which now lists commands in help order. `ghost init --with checks` is gone; run `ghost checks init`. `ghost validate` takes no file argument; pass `--package <dir>`, and its human format is now `--format text`. `gather` and `pull` drop `--run` and `GHOST_RUN_ID`, events no longer carry `run`, and `ghost stats` drops its sequence observations. `init`, `new`, and `checks init` drop `--format`. `ghost stats` moves to the advanced help, and every command's help text is rewritten from one source.
