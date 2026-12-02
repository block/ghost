# Alder

Alder is an example brand: a design language packaged for agents writing raw HTML and CSS. It has no install, build, or dependencies. Its `.ghost/` package carries the guidance, tokens, primitives, and worked compositions an agent selects from.

## Use

Prepare a workspace with the HTML vessel and Alder as its package:

```bash
ghost new my-page \
  --vessel "https://github.com/block/ghost#main:vessels/html" \
  --package "https://github.com/block/ghost#main:examples/alder"
```

From a clone of this repository, `--vessel vessels/html --package examples/alder` does the same. To add Alder to an existing repo, copy the package:

```bash
cp -R examples/alder/.ghost .ghost
```

## Loop

```bash
ghost gather
ghost pull <selected-node> [...]
# generate HTML/CSS
ghost review
```

## Structure

`index.md` is the cover. `foundation.*` nodes hold everywhere: the reader's
job, hierarchy, rhythm, surfaces, color, shape, type, motion, temperature, and
the deletion pass. `context.*` nodes bend them for one situation: editorial,
email, data-dense consoles, or conversation. `standard.model-defaults` keeps
only the model defaults Alder's own nodes do not already decide. Every value
lives in `materials/values.css`, and every ban lives in `checks/`.

## Adapting

Change values in `materials/values.css` and fonts in `materials/fonts/`, then
rewrite the sentences that state Alder's answers: the radius character in
`foundation.shape`, the hues and their ladder in `foundation.palette`, the
typeface in `foundation.type`, and the voice in `foundation.temperature`.
Rewrite `checks/values.md` with them. The relationships hold for any brand:
one radius for what you click and one for what contains, a gray spine with a
closed hue set, one type voice, and words and motion at one temperature.

## Curation

Each example says what to keep and what to change. Together they demonstrate
every closed set the foundations name: the emphasis ladder, text variants,
tones, and elevation tiers. Regenerate examples whenever values or answered
foundation sentences change. Add one when repeated work proves a gap, not
because a surface might exist someday.
