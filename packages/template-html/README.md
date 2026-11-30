# template-html

A starting workspace for plain HTML pages. `ghost new` copies it into a fresh
directory and copies a ghost package into `.ghost/` beside it.

```bash
ghost new my-page --template packages/template-html
```

## Contract with the package

The template and the package meet at one path:
`.ghost/materials/values.css`. That file holds CSS custom properties only,
and references fonts and assets by relative `url()`. `index.html` links it.
The template names no property; the agent reads the file and uses the names
it finds there.

A package without the file still copies. The link in `index.html` then
breaks visibly.

## Files

- `index.html`: an empty page with landmarks and the values linked.
- `AGENTS.md`: how to work here. `ghost new` appends a block naming the
  package.
- `CLAUDE.md`: one line, `@AGENTS.md`. Claude Code reads `CLAUDE.md`, not
  `AGENTS.md`; the import loads the same instructions.
- `.stylelintrc.json`: colors, typefaces and font sizes only through
  `var()`. Inline `<style>` blocks are linted too. `.ghost/` is not linted.
- `lint.mjs`: runs stylelint, and skips with a note when dependencies are
  not installed. Installing is the launcher's job.

## As a kit

A brand can keep this template and its packet in one repo, with the packet
in `.ghost/`. `ghost new <dir> --template <kit>` then copies the kit whole and
uses its packet. Keep the boundary: brand guidance lives only in `.ghost/`,
and the template's files say nothing about the brand.
