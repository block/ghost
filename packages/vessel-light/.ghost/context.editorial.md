---
for: Heroes, marketing pages, pull quotes, or full-bleed dark moments.
materials:
  - materials/examples/composition.editorial.html
  - materials/tokens.css
---

Condition: this node applies to marketing, landing, and editorial surfaces —
never to product UI.

## Usage

Editorial surfaces invert the product type rules. Display scale is not an
indulgence here; it is the job.

Pull quotes are visual punctuation for longform. They interrupt reading with
verdicts, not decoration. The tracked uppercase label is the kicker grammar.
It gives the page a hard editorial edge before the headline lands.

Monochrome remains the spine, but editorial is the loud end of the expression
ladder (see foundation.palette). Commit to few colors at scale; variety is
where expression collapses into decoration.

Start from `materials/examples/composition.editorial.html`. The display and
dark-surface tokens it uses live in `materials/tokens.css`.

A hero built at product scale reads as timid. Timidity is drift here, exactly
as spectacle is drift in product UI.

## Rules

- Use the `--heading-display-*` tokens — size, line height, and weight —
  when the words are the composition. The display tier belongs to this
  context (see foundation.type for the scale's character).
- Section rhythm uses `--section-padding-vertical`.
- The sanctioned dramatic moment is the full-bleed dark section. Use the
  `--surface-dark-*` family and let contrast carry the scene.
- Up to two expression hues per page as atmosphere — a tinted dark section,
  a colored pull-quote accent, a duotone image moment.
- There is one primary action per page, and it keeps the control radius from
  foundation.shape.

## Never

- Never stretch a product stack until it looks important — instead use
  `--section-padding-vertical` for section rhythm.
- Never use pull quotes as decoration — instead let them interrupt reading
  with a verdict; they are visual punctuation for longform.
- Never let variety carry the expression — that is where expression
  collapses into decoration; instead commit to few colors at scale, up to
  two hues per page.
- Never allow competing calls to action — editorial confidence does not
  excuse them; instead keep one primary action per page.
- Never build a hero at product scale — it reads as timid, and timidity is
  drift here exactly as spectacle is drift in product UI; instead let the
  display scale do its job.
