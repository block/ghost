# vessels

A vessel is the environment an agent works in: starter files, a lint, and
instructions for the agent. It says nothing about the brand. `ghost new`
copies a vessel into a fresh directory and copies a ghost package into
`.ghost/` beside it.

Each directory here is one vessel, and everything in it lands in the
workspace. This README and `package.json` stay here; the `package.json`
installs lint dependencies for the repository's own tests.

| Vessel | For |
| --- | --- |
| `html` | Plain HTML pages, with no build step. |

```bash
ghost new my-page --vessel "https://github.com/block/ghost#main:vessels/html"
```

From a clone of this repository, `--vessel vessels/html` does the same.

## Contract with the package

A vessel and a package meet at named paths in `.ghost/`. For web vessels the
path is `.ghost/materials/values.css`: CSS custom properties only, with fonts
and assets referenced by relative `url()`. The vessel names no property; the
agent reads the file and uses the names it finds there.

A package without the file still copies. The vessel's lint then fails on the
link, before anything else runs.

## html

- `index.html`: an empty page with landmarks and the values linked.
- `AGENTS.md`: how to work here. `ghost new` appends a block naming the
  package.
- `CLAUDE.md`: one line, `@AGENTS.md`. Claude Code reads `CLAUDE.md`, not
  `AGENTS.md`; the import loads the same instructions.
- `.stylelintrc.json`: colors, typefaces and font sizes only through
  `var()`. Inline `<style>` blocks are linted too. `.ghost/` and
  `*.email.html` files are not linted; email clients ignore custom
  properties, so email carries literal values.
- `lint.mjs`: checks that every `.ghost/` path a page or stylesheet links
  exists, then runs stylelint. Stylelint is skipped with a note when
  dependencies are not installed; installing is the launcher's job.
- `package.json`: the workspace's lint script and its dependencies.

## Inhabited vessels

A brand can keep a vessel and its packet in one repo, with the packet in
`.ghost/`. `ghost new <dir> --vessel <repo>` then copies it whole and uses
its packet. Keep the boundary: brand guidance lives only in `.ghost/`, and
the vessel's files say nothing about the brand.
