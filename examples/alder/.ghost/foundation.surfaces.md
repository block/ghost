---
for: Any card, popover, modal, dialog, scrim, or bordered container.
---

A surface is the only way an element gets a background, border, radius or
shadow, through the `.surface` classes in `materials/primitives.css`. A
container that needs treatment first needs a surface role. Role, padding,
radius, border and elevation give enough range for page flow, cards,
popovers, muted blocks and dark moments without one-off boxes.

The default surface is flat: no border, no shadow, no gradient, no blur.
Ordinary content does not need an outline to prove it exists, and a region
holds one surface level, with spacing and type inside it. A card groups one
task, such as a form or a table, and carries the border and the card
elevation; what sits inside it stays flat.

Elevation states hierarchy, in three tiers. A card sits in the flow, a
popover floats above it, a modal interrupts the task. Pick the tier the
interaction calls for, never one that looks close. Shadows a component owns,
such as the button's, stay with that component.

Borders are structural: inputs, cards, overlays, the rows of a table, a
collapsed tool call. Assistant text
and ordinary prose take space, tone and type instead.

`materials/examples/composition.overlay.html` shows the interrupting end:
scrim, modal radius and shadow, a compact header, a clear footer.
