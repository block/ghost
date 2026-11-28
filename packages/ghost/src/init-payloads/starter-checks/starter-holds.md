---
name: Starter holds
description: Flags changes that break the starter foundations in ways a reviewer can see in the diff.
severity: medium
references:
  - foundation.color
  - foundation.type
  - foundation.layout
  - foundation.composition
  - foundation.controls
  - foundation.motion
  - foundation.voice
  - context.conversation
---

These flags cover what the starter foundations decide and a diff can show.
When the brand owner answers a foundation's open question, update the flag
that names it, or delete the flag with the decision it checked.

Flag a raw color value where a custom property from `materials/values.css`
fits, and a status color used where its meaning does not apply.
(`foundation.color`)

Flag a font size outside the type scale, and a second display face added to a
view. (`foundation.type`)

Flag a one-off margin between siblings in a stack, a shadow on ordinary
content, and one radius applied to both controls and containers.
(`foundation.layout`)

Flag two primary actions in one view, and destructive styling on an action
that does not destroy anything. (`foundation.composition`,
`foundation.controls`)

Flag a looping animation that is not a loading state.
(`foundation.motion`)

Flag exclamation points and apologies in interface copy, and a provisional
value presented as the brand's answer. (`foundation.voice`)

Flag assistant turns wrapped in bubbles or cards, and separate stop and send
buttons in a composer. (`context.conversation`)
