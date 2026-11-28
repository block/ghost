---
for: Spacing, grouping, and containing elements in a view.
materials:
  - materials/values.css
---

Space states relationships. Related things sit closer together than
unrelated things, and every gap comes from the spacing steps in
`materials/values.css`. When something does not fit, change the stack or the
step, never a one-off margin.

Surfaces are flat by default. A border or a background marks something a
person interacts with, or something that sits above the page, such as a menu
or a dialog. Ordinary content does not need a box to prove it exists.

What a person clicks and what contains things take different corner radii.

Known gap: the radii. The open question is how round a control is, and how
round a container is. Ask the brand owner; do not invent values. Until
answered, use the provisional radii in `materials/values.css`.
