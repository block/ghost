---
for: Laying out any view.
---

All layout is stacks, built with the `.stack` classes in
`materials/primitives.css`. Rhythm comes from the gap between siblings, one
of the five steps from `--gap-xs` to `--gap-xl`, never from a margin on
whichever element was touched last. When spacing feels wrong, change the
gap or split the stack; do not tune single pixels.

The default is a column at the medium gap, stretched: the ordinary reading
rhythm. Columns hold forms, cards, message lists, modal bodies, settings,
empty states and page sections.

Rows are conditional: controls, metadata lines, compact status, paired label
and value. A row that starts to wrap wanted to be a column.
