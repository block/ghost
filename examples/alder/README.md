# Alder

Alder is an example brand: a design language packaged for agents writing raw HTML and CSS. It has no install, build, or dependencies. Its `.ghost/` package carries the guidance, tokens, primitives, and worked compositions an agent selects from.

## Use

Prepare a workspace with the HTML vessel and Alder as its packet:

```bash
ghost new my-page \
  --vessel "https://github.com/block/ghost#main:vessels/html" \
  --packet "https://github.com/block/ghost#main:examples/alder"
```

From a clone of this repository, `--vessel vessels/html --packet examples/alder` does the same. To add Alder to an existing repo, copy the package:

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

The corpus is factored by rate of change under adaptation: `foundation.*` nodes carry Alder's load-bearing decisions — value-free decision logic that survives any adaptation, plus the identity dials (shape, palette, type, temperature), each stating Alder's current answer; `context.*` nodes are named situations that re-tune the contract; `standard.model-defaults` is the model's measured shared defaults (prune lines your brand legitimately violates) and `foundation.tells` guards near-misses of Alder's own signature. Every literal value lives in `materials/values.css`.

## Curation

Each example says what to keep and what to change. Together they demonstrate every closed set the foundations enumerate: the emphasis ladder, text variants, tones, and elevation tiers. Regenerate examples whenever tokens or answered foundation values change. Add one when repeated work proves a gap, not because a surface might exist someday.
