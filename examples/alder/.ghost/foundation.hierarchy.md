---
for: Any view containing text or actions.
---

Hierarchy is a closed vocabulary, not a size slider. Every piece of text and
every control takes a class from `materials/primitives.css`; anything
outside the set is a broken primitive, not a variant. Editorial headings are
the one exception, set from values as `context.editorial` says.

Text variants are named for jobs. Display leads a rare editorial moment.
Headline names a section. Title anchors a card, a dialog, or a compact
region. Body carries reading. Label names structure: field labels, category
tags, bylines, metadata, compact status. Mono carries code and machine
detail.

Tone is part of the message. Default is the reading plane, muted carries
secondary information, and inverse sits on dark or primary surfaces. The
status tones, success, warning, info and destructive, appear only when the
words have that meaning. Reach for tone and weight before size: a secondary
note wants muted body or label, not a smaller custom size. If prose needs
emphasis, improve the sentence first.

Controls step down a ladder: primary, secondary, outline, ghost, link.
Primary is the action the view exists to complete, and `--primary-budget`
caps it. Some views earn none: a steady status view or an open comparison
has nothing to complete, and promoting an action anyway puts the system's
thumb on the scale. Destructive is a meaning, not a rung; it names the act it
performs and is never borrowed for urgency.

Fields stay quiet until used: a label above, a hairline border, a muted
placeholder, the focus ring when engaged. An error states the fact next to
the field that caused it, not in a toast or a banner.

Figures that will be compared or scanned, such as amounts, counts and dates
in columns, take tabular numerals (`--numeric-tabular`) with the unit tight
to the number. Balanced wrapping is for headings and compact statements,
never body copy.

`materials/examples/composition.form.html` shows the decision order: stacked
labels and fields, compact helper text, one submit, a secondary escape.
