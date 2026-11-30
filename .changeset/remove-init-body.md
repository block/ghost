---
"@design-intelligence/ghost": minor
---

Breaking: removes `ghost init --body`; `ghost init` now always scaffolds the starter package. The example brand it installed is now Alder, in `examples/alder`; pass it to `ghost new` with `--packet "https://github.com/block/ghost#main:examples/alder"`.
