---
for: Any transition, animation, or hover treatment.
materials:
  - materials/tokens.css
---

## Usage

Motion is evidence of a state change. It confirms hover, press, reveal,
collapse, entrance, exit, and spatial movement. It does not entertain.

The entire vocabulary is three duration roles and one ease, defined in
`materials/tokens.css`. The ease's
character is a brand answer — see the temperature signature.

Prefer opacity and small transform changes. If removing an animation does not
reduce comprehension, the animation was decoration.

Condition: marketing and editorial surfaces may stage entrances — scroll
reveals and section transitions are part of editorial rhythm, still built
from the three durations and the one ease. In product UI the same staging is
decoration.

## Rules

- The vocabulary is exactly three duration roles and one ease.
- Fast is for hover and press.
- Normal is for reveals, fades, and small state changes.
- Slow is reserved for spatial transitions where the user needs to
  understand movement.
- Nothing loops except explicit loading states. A spinner may continue
  because work continues.

## Never

- Never introduce novelty easings because a surface feels static — instead
  stay on the one ease; its character is a brand answer (see the temperature
  signature).
- Never ship decorative pulsing, floating, glowing, or attention-seeking
  keyframes — they are off-language; instead loop nothing except explicit
  loading states.
- Never keep an animation whose removal does not reduce comprehension — it
  was decoration; instead delete it and prefer opacity and small transform
  changes where motion earns its place.
- Never stage entrances in product UI — that staging is decoration there;
  instead reserve scroll reveals and section transitions for marketing and
  editorial surfaces.
