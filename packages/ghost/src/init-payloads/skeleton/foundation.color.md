---
for: Choosing or applying color.
materials:
  - materials/values.css
---

Color is assigned by role. An element that needs a color first needs a role:
surface, text, border, accent, or a status. The values for each role live in
`materials/values.css`; use the custom properties, never a raw value.

Status colors carry their meaning and nothing else. Destructive means
destructive, success means success. When a status color is on screen, the
rest of the view stays on the base roles.

The accent is for the one thing a person should act on. It does not decorate.

Known gap: the palette. The open question is which colors this brand owns,
and how much of them a page may carry. Ask the brand owner; do not invent
values. Until answered, use the monochrome provisional set in
`materials/values.css`.
