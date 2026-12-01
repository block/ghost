# Working in this workspace

This is a plain HTML workspace. There is no build step.

- Make one page per file. Start from `index.html`, which already links the
  brand's values. Link any other stylesheet the package names.
- Put styles in a `<style>` block or in `styles.css`.
- Take every color, typeface, size and space from the custom properties in
  `.ghost/materials/values.css`. Open that file to see their names.
- Email files end in `.email.html`. Email clients ignore custom properties,
  so these files carry literal values and the lint skips them.
- Run `npm run lint` before you finish, and fix what it reports.
