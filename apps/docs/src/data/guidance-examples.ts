export const guidanceExamples = [
  {
    label: "visual decision",
    path: "pattern.crop-with-intent.md",
    body: `---
for: Photography. Gather when a composition uses a photo.
---

# Crop with intent

Crop around one clear subject. Let the subject meet at least one edge.
Open \`materials/photography/portrait.jpg\` to see the crop at full size.

Reject cautious full-object framing and collages that avoid choosing a focal point.`,
    palette: [],
  },
  {
    label: "product pattern",
    path: "condition.blocked-progress.md",
    body: `---
for: Blocked progress. Gather when someone cannot continue a task.
---

# Keep a path forward

Keep the explanation and one next action together. Build it from
\`src/components/error-state/index.tsx\`; open the file before composing the screen.

If the person cannot resolve the problem, state what happens next. Do not end on a disabled control.`,
    palette: [],
  },
  {
    label: "named file",
    path: "asset.color-roles.md",
    body: `---
for: Exact color roles and values. Gather before assigning color.
---

# Color roles

Ink carries content. Signal marks selection. Correction marks review.

\`materials/values.css\` holds the exact values. Open it before assigning color,
and link it rather than copying values into the page.`,
    palette: [
      ["ink", "#171714"],
      ["signal", "#e8df55"],
      ["correction", "#c83e36"],
    ],
  },
] as const;
