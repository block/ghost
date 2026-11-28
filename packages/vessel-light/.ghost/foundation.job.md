---
for: Any new view before its structure or register is chosen.
materials:
  - materials/examples/composition.form.html
  - materials/examples/composition.table.html
  - materials/examples/composition.editorial.html
  - materials/examples/composition.overlay.html
  - materials/examples/composition.conversation.html
  - materials/examples/email.html
---

## Usage

Before any structure exists, name what the reader does next with the view.
The topic never picks the shape; the reader's job does. A billing question
is not "a billing page" — it is a form to fill, a table to scan, a decision
to confirm, or a thread to continue, and each of those is a different
composition. A view built for the wrong job does not merely look off; it
misleads.

Read the request's verbs, not its nouns: "edit / set up / submit" routes to
form; "compare / list / review the records" to table; "announce / tell the
story" to editorial; "confirm / are you sure" to overlay; "ask / draft with
me" to conversation. When two jobs fold into one request, build for the job
the reader performs on this view, now — the other job is the next view. When
a job fits none of these, compose from the grammar and say so.

Three shapes lie about the job, and we refuse them everywhere; they are
listed under Never.

## Rules

The examples live in `materials/examples/`.

- **Fill something in** — settings, signup, any submit-and-done task —
  routes to the form example (`composition.form.html`): stacked labels and fields, one submit,
  secondary escape.
- **Scan and compare records** — lists, audits, anything with rows and
  figures — routes to the table example (`composition.table.html`), in the data-density context.
- **Read a narrative** — a landing page, an announcement, a story — routes to the editorial example (`composition.editorial.html`), in the editorial context.
- **Stop and decide** — a confirmation, a destructive act, a choice that
  interrupts the task — routes to the overlay example (`composition.overlay.html`). The decision is the
  view.
- **Converse with the system** — an AI thread, an agent console, a prompt
  composer — routes to the conversation example (`composition.conversation.html`).
- **Be notified elsewhere** — receipts, alerts, anything that lands in an
  inbox — routes to the email example (`email.html`), in the email context.
- A view reporting a live or ongoing state carries its freshness — "updated
  2 min ago" — in quiet metadata.

## Never

- Never force the nearest example when a job fits none of these — instead
  compose from the grammar and say so.
- Never lead with an announcement headline when the view's content is an
  artifact the reader will review — a draft, a filled form, a generated
  plan. "Here's your draft" in display type demotes the actual deliverable —
  instead lead with the artifact; the artifact sitting there with its
  actions is the statement that it is ready.
- Never present a moving value as a settled fact — it is a small lie the
  reader eventually catches; instead carry the view's freshness — "updated
  2 min ago" — in quiet metadata.
- Never put recommendation framing on a choice the system cannot honestly
  make — it is manufactured confidence, and it reads that way; instead
  present the material and withhold the verdict when the decision belongs to
  the reader.
