# template-html

A starting workspace for plain HTML pages. `ghost new` copies `template/`
into a fresh directory and copies a ghost package into `.ghost/` beside it.
Everything in `template/` lands in the workspace; this README and the
package's `package.json` stay here.

```bash
ghost new my-page --template "https://github.com/block/ghost#main:packages/template-html/template"
```

From a clone of this repository, `--template packages/template-html/template`
does the same.

## Contract with the package

The template and the package meet at one path:
`.ghost/materials/values.css`. That file holds CSS custom properties only,
and references fonts and assets by relative `url()`. `index.html` links it.
The template names no property; the agent reads the file and uses the names
it finds there.

A package without the file still copies. `npm run lint` then fails on the
link, before stylelint runs.

## Files

- `index.html`: an empty page with landmarks and the values linked.
- `AGENTS.md`: how to work here. `ghost new` appends a block naming the
  package.
- `CLAUDE.md`: one line, `@AGENTS.md`. Claude Code reads `CLAUDE.md`, not
  `AGENTS.md`; the import loads the same instructions.
- `.stylelintrc.json`: colors, typefaces and font sizes only through
  `var()`. Inline `<style>` blocks are linted too. `.ghost/` is not linted.
- `lint.mjs`: checks that every `.ghost/` path a page or stylesheet links
  exists, then runs stylelint. Stylelint is skipped with a note when
  dependencies are not installed; installing is the launcher's job.
- `package.json`: the workspace's lint script and its dependencies.

## As a kit

A brand can keep this template and its packet in one repo, with the packet
in `.ghost/`. `ghost new <dir> --template <kit>` then copies the kit whole and
uses its packet. Keep the boundary: brand guidance lives only in `.ghost/`,
and the template's files say nothing about the brand.
