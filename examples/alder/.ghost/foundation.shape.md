---
for: Choosing or implementing any radius or corner treatment.
---

Alder has two radius roles, and they never swap: `--radius-control` for what
you click and `--radius-surface` for what contains, both in
`materials/values.css`. Controls are pills. The pill is Alder's most visible
signature; a rectangular button is a different design system, not a
variant.

The surface radius is rounder than a default component library and stops
short of bubbly. A table's data surface takes `--radius-sm`, so the signature
stays on cards. The `.button` and `.surface` classes in `materials/primitives.css`
already apply both roles; use them rather than setting a radius by hand.
