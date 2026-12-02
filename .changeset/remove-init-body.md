---
"@design-intelligence/ghost": minor
---

Breaking: removes `ghost init`. Every setup now has a vessel: `ghost new <dir> --vessel <src>` writes the starter package into the workspace's `.ghost/` when no `--package` is given and the vessel holds none, and never takes a package from the directory it runs in. `initGhostPackage` in `@design-intelligence/ghost/package` still writes the starter to a directory. The example brand `ghost init --body` installed is now Alder, in `examples/alder`; pass it to `ghost new` with `--package "https://github.com/block/ghost#main:examples/alder"`.
