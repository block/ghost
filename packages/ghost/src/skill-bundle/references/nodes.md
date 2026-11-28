---
name: nodes
description: Write durable ghost guidance with discriminating context, purposeful prose, conditions, replacements, and useful examples.
---

# Recipe: Write Guidance Nodes

**Goal:** write the smallest node that forces a real brand decision. Package
shape belongs in [schema.md](schema.md); this recipe owns the guidance itself.

## One node, one purpose

A node is one coherent decision with one applicability. Split only when a body
contains another decision that should be gathered in a different situation.
Do not split by destination or component name.

Use `for` as retrieval payload, not summary. State the situation or activity
the guidance is for, never an audience. Read it alone: if it fits every brand
or almost every task, it will not help selection. Put what to do and why in
the body.

## The body is short prose

Lead with the stance: the decision, and the plausible alternative it rejects.
Add only what the agent cannot get elsewhere: the condition it holds in, the
file to use, and any open question. Most nodes need no headings.

Route each claim by what enforces it:

- **Reasoning** the agent must carry into cases the author did not foresee
  stays in the body.
- **Values and mechanical rules**, such as a color, a spacing step, or a type
  size, go in a file under `materials/`, such as `materials/values.css`. The
  node names the file and says when to open it; it does not restate the values.
- **Bans and obligations a reviewer can see in a diff** go in a check under
  `checks/` that references the node. Checks are never pulled, so a list of
  rejected moves never sits in generation context.

State each claim once. If a claim fits none of these, cut it.

When the brand has not decided something, write the gap where the decision
would go: name it, say to ask the brand owner and not to invent a value, and
name the provisional value to use until then.

```markdown
Known gap: the radii. The open question is how round a control is, and how
round a container is. Ask the brand owner; do not invent values. Until
answered, use the provisional radii in `materials/values.css`.
```

Altitude lives in prose:

- State universal guidance plainly.
- Give narrower guidance a condition that names when it holds.
- Name the reversal condition when a decision can legitimately flip.
- Do not encode scope through folders, hierarchy, inheritance, or edges.

While drafting, ask three questions. They are prompts, not fields:

1. **Why:** what stance or tradeoff forces the choice?
2. **With what:** which files let the agent act on it?
3. **How assembled:** which relationships or opening structure must hold?

A node may answer one or all three. Name each file by its `materials/` path in
the sentence that says when to open it; keep interpretation in prose.

## Write decisions, not brand-deck language

A useful sentence rejects a plausible alternative. "We value clarity and
trust" does not steer. "State what remains safe before asking the person to try
again" does.

Keep real absolutes. `Never` and `always` are correct for human-confirmed hard
lines. Elsewhere, remove filler and unchosen hedges: "elevate," "delight,"
"seamless," "best-in-class," "generally," "where possible," and "consider."
If the human has not picked a side, return to authoring rather than laundering
uncertainty into prose.

## Patterns bind and open

A pattern fixes part of a reusable structure and leaves the rest available:

- **Bound:** what must not be redecided, such as what appears first, exactly
  once, or never competes for attention.
- **Open:** where the agent may choose within limits, such as evidence form,
  secondary content, or tone within a range.

Everything bound is a template. Nothing bound is vibes. Use a starting-structure
file under `materials/` only when the opening structure itself must be copied
verbatim; see [materials.md](materials.md).

## Rejections name the replacement

When the stance rejects a move, write **not X; instead Y; recognize the switch
by Z** in one passage. Negation alone makes the rejected default more salient
without committing the replacement. Put shared model behavior in
`standard.model-defaults`; put a brand-specific rejection in the applicable
foundation, context, or pattern node.

```markdown
---
for: Building or reviewing a performance dashboard.
---

Not rounded cards, celebratory gradients, and a wall of equal metrics.
Instead use one accountable fact, its evidence, and one priced next action on a
flat surface. Recognize the switch: removing the logo should not leave a generic
SaaS dashboard behind.
```

Purge the rejected pattern from examples and starter structures. Catch the
regression with a check; do not make prose carry review alone.

## Explain examples

If a node includes or points to an example, say what the agent should keep and
what should change with the task. Name the situation it fits when needed. If
you cannot give those instructions, leave the example out.

## Reusable blocks earn prose by purpose

Generic primitives need no node merely because they exist. A primitive earns
prose only for its brand-specific divergence. A reusable block earns a node when
it encodes a distinguishable user moment or arrangement.

For a reusable block, write a short body in this rhythm:

- **For:** the user need, not the widget.
- **Reach when:** the user's first question.
- **Not when:** the neighboring purpose to choose instead, and the misuse
  that stretches it beyond its job.

Two blocks that answer the same first question are one purpose, not two nodes.
Keep props and API reference out of the body. The implementation is swappable;
the purpose is durable.

## Drafting gate

Before curation, ask:

| Dimension | Question |
| --- | --- |
| Testimony | Can you name the human words or evidence behind this? |
| Discrimination | Does the `for` payload select a real situation rather than a topic? |
| Force | Does the body decide something and reject a plausible alternative? |
| Altitude | Is it universal on purpose, or conditioned? |
| Residue | Is it free of starter prose, API mirroring, and brand-deck filler? |

A weak answer returns to the human or evidence. Scores do not make guidance
canonical; human curation does.

## Match the form to the failure

| If the agent keeps... | Author... |
| --- | --- |
| missing guidance | sharper `for` payload; universal guidance may belong on the cover |
| inventing values | a values file the node names, or a stated gap with its provisional value |
| producing generic output | a rejection with its replacement, plus a well-explained example |
| choosing the wrong structure | bound/open pattern and, when needed, a starting-structure file |
| crossing a hard line | invariant prose plus a review check |
| applying guidance too broadly | a condition or reversal condition |
| making the wrong tradeoff | a decision trace with the losing alternative |

## Never

- Never write a node the human neither said, showed, nor accepted.
- Never make a node a container for observations or implementation inventory.
- Never duplicate API documentation unless the API itself is the guidance.
- Never use a broad `for` payload to compensate for unrelated decisions in one body.
- Never put a list of bans in a node body; write the replacement in prose and
  move the bans to a check.
