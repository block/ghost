# ghost-site

A zero-framework companion tool for [ghost](https://github.com/block/ghost) that compiles any `.ghost/` package into a static, interactive brand guidelines website.

- **Auto-synced:** Re-running `sync` (locally or in CI) rebuilds `generated/` from `.ghost/` without touching custom design work in `theme/` or `site.config.yml`.
- **Editorial starter design:** Ships a restrained, token-driven starter theme with an overview with the brand identity, guideline shortcuts, and visual samples when the package supplies them, Logo Locker, full-bleed Color Studio with hairline click-to-copy specs and WCAG contrast badges, package-faithful Typography specimens and token tables, an interactive Iconography studio with live axis scrubbers, headline hover source links to the backing `.ghost/` node, structured Do/Don't and Reject/Replace blocks, `requires` cross-links, and sandboxed HTML + image galleries.
- **AI-customizable without breaking sync:** Includes `skill/SKILL.md` so any coding agent can redesign `theme/` using the brand's own `.ghost/` guidance while keeping every token, asset, and rule bound to `generated/`.

## Requirements

- Node.js 20.19+ or 22.12+ (reuses built `@design-intelligence/ghost` package readers and validation; run `pnpm --filter @design-intelligence/ghost build` first).

## Quickstart

Initialize a guideline site from any `ghost.package/v1` directory:

```bash
node packages/ghost-site/ghost-site.mjs init ./path/to/.ghost --out ./brand-site
```

For paired packages with a separate universal standards package, pass `--universal`:

```bash
node packages/ghost-site/ghost-site.mjs init ./path/to/.ghost --universal ./path/to/universal --out ./brand-site
```

Preview locally:

```bash
node packages/ghost-site/ghost-site.mjs serve --out ./brand-site --port 4173
```

Refresh live brand data after `.ghost/` changes (never modifies `theme/` or `site.config.yml`):

```bash
node packages/ghost-site/ghost-site.mjs sync --out ./brand-site
```

## Directory Layout

```text
<site-dir>/
  index.html               # Redirects to ./theme/
  site.config.yml          # Human + AI owned: source paths, title, source_url, chapter order, hidden kinds, intros
  generated/               # COMPILER OWNED: staged and replaced on every `sync`
    brand-data.json        # Normalized brand model (ghost-site.brand-data/v1)
    brand-tokens.css       # Semantic --brand-* tokens, raw swatches, and @font-face rules
    assets/                # Copied local logos, fonts, icons, image examples, and HTML examples
  theme/                   # HUMAN + AI OWNED: created on `init`, never touched by `sync`
    index.html             # Semantic shell loading generated/brand-tokens.css + theme.css + render.js
    theme.css              # Editorial styles driven by var(--brand-*)
    render.js              # Pure client renderer reading generated/brand-data.json
```

`checks/` inside `.ghost/` is never compiled or published. Agent-only sections (`## Skeleton`, `## Open`, `## Check`) stay behind a collapsed disclosure, and `standard.*`, `shared.*`, and `--universal` nodes live in a dedicated **Standards** section.

`sync` writes repeatable output: unchanged inputs produce byte-identical files in `generated/`. Each run builds into a sibling temporary directory, then moves the old `generated/` aside before installing the new one, so build errors leave the previous output intact (the replacement itself takes two steps). Copied HTML examples are sanitized before writing and include a `script-src 'none'` Content-Security-Policy `<meta>` tag; `ghost-site serve` also adds the matching HTTP header, and the starter theme renders them inside `sandbox=""` iframes.

Copied SVG files retain supported presentation rules, such as fill and stroke, from embedded stylesheets, including rules inside media queries. Stylesheets in copied SVGs cannot import CSS or reference external assets. SVGs embedded inline in a page omit stylesheets.

## `site.config.yml` Reference

```yaml
source:
  package: "../.ghost"
  # universal: "../universal"

# Optional overrides (all preserved across `sync`)
title: "Acme Studio"
subtitle: "Living brand guidelines"
# Optional override for headline hover `</>` source links (auto-detected from git remote when omitted)
# source_url: "https://github.com/org/repo/blob/main/.ghost"
chapterOrder:
  - foundation
  - context
hiddenKinds: []
intros:
  overview: "Optional human-authored introduction for the overview."
  kind:foundation: "Optional intro for the Foundation section."
  foundation.color: "Optional intro for a specific chapter."
```

## Automatic CI Sync (GitHub Actions)

Keep `brand-site/generated/` synced in the repository whenever `.ghost/` changes on `main`:

```yaml
name: Sync Brand Guidelines Site

on:
  push:
    branches: [main]
    paths:
      - ".ghost/**"
      - "brand-site/site.config.yml"
      - "brand-site/theme/**"

permissions:
  contents: write

jobs:
  sync:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803 # v6.1.0
      - uses: pnpm/action-setup@fc06bc1257f339d1d5d8b3a19a8cae5388b55320 # v4.4.0
      - uses: actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020 # v4.4.0
        with:
          node-version: "22"
          cache: pnpm
      - name: Install dependencies and build ghost
        run: |
          pnpm install --frozen-lockfile
          pnpm --filter @design-intelligence/ghost build
      - name: Sync generated brand data from .ghost/
        run: node packages/ghost-site/ghost-site.mjs sync --out ./brand-site
      - name: Commit updated generated/ files
        run: |
          git config user.name "github-actions[bot]"
          git config user.email "github-actions[bot]@users.noreply.github.com"
          git add brand-site/generated
          git diff --cached --quiet || git commit -m "chore(brand-site): sync from .ghost/"
          git push
```

This example updates `brand-site/generated/` in the repository. Because pushes made with the default `GITHUB_TOKEN` do not trigger a branch-based GitHub Pages build, publishing to GitHub Pages requires a separate deployment step (for example, uploading `brand-site/` with `actions/upload-pages-artifact` and deploying with `actions/deploy-pages`, as in `.github/workflows/deploy-pages.yml`). Because `brand-site/` is pure static HTML, CSS, JS, and JSON, any static host can also deploy it directly with no build step.

## Updating an Existing Starter Theme

To preview a newer starter, run `init` against the same package in a new output directory. Compare its `theme/` with your existing theme and merge the changes you want. Regular `sync` refreshes generated data and preserves your theme and site config.

## Customizing the Design with AI

Hand `skill/SKILL.md` to Claude Code, Codex, Goose, or Cursor and ask it to redesign `theme/` for your brand. The skill enforces three rules:

1. Gather and pull the brand's own `.ghost/` guidance first.
2. Edit only `theme/` and `site.config.yml`, never `generated/`.
3. Bind all colors, typography, assets, and rules to `generated/brand-tokens.css` and `generated/brand-data.json` so future `sync` runs update the redesigned site automatically.

## Running Tests

```bash
pnpm --filter @design-intelligence/ghost-site test
```
