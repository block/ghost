---
for: Transactional email only.
---

Email clients do not honor the web contract: custom properties, external
stylesheets, flex layout and webfonts are unreliable there. So email inverts
the rule that values come from tokens. Values are transcribed by hand from
`materials/values.css`, which stays the source; when a token changes,
transcribe it again. Hardcoded hex in email is fidelity, and outside email
it is a violation.

Name the file `<name>.email.html`. Start from
`materials/examples/email.html`, which carries the transcribed values. Build with table layout, a fixed-width wrapper, predictable cells and
bulletproof buttons. The radius roles survive as values even where their
names cannot travel. HK Grotesk falls back to the system stack, so the voice
has to hold without the font. Tabular numerals travel as
`font-variant-numeric: tabular-nums` on the figure cells.

Fidelity here is boring structure. The brand survives the medium: a gray
spine, quiet factual copy that says who did what, at most one primary
action, such as the link to the full record, and no celebration. A receipt gets
one degree of warmth, the single expressive moment from `foundation.palette`,
never a palette.
