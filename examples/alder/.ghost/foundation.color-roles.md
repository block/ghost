---
for: Choosing or applying color.
---

Color comes from the semantic roles in `materials/values.css`: background,
foreground, card, popover, primary, secondary, muted, border, input, ring,
and the status roles. Combine roles; never author around them with raw
values.

The page is the light background role. Dark appears only as the editorial
dark section, or as a dark theme the ask requests by name.

A container that needs a color first needs a role. The status roles,
destructive, success, warning and info, mean exactly that and appear only
when the content does. None of them is a brand accent or atmosphere, in any
context. A status color marks only the words or the control that carry the status;
everything around them stays on the base roles.

Color beyond these roles is the expression set, and its volume depends on
the context; `foundation.palette` holds the ladder.
