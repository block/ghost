---
name: steering-audit
description: Audit a ghost package for steering coverage.
---

# Recipe: Audit Steering Coverage

A steering audit asks whether a ghost package can move generation away from the
generic median. It is not a validation pass; `ghost validate` handles package
shape.

Start with:

```bash
ghost validate
ghost gather --format json
ghost stats --format json
```

If checks are installed and a diff exists, run `ghost review` too.

## Headline the audit with pull rate

Report first:

- **Menu size:** total nodes and how many carry a `for` line that selects a
  real situation. Read the menu from `ghost gather --format json`.
- **Pull rate:** which nodes were offered and pulled, from `ghost stats`. If a
  node is not pulled when it applies, its `for` line or the task selection is
  failing. This is the tuning instrument.

## Corpus-level table

| Row | Status | Evidence | Next move |
| --- | --- | --- | --- |
| Retrieval | strong / weak | `for` lines, ids, cover | sharpen `for` lines or move universal guidance to the cover |
| Replacements | present / missing / vague | `standard.model-defaults`, review packet | write not-X-instead-Y replacements |
| Consistency | clean / conflicting | prose vs files under `materials/` | update or remove stale files |
| Stance | present / missing | cover, `foundation.*` | write forced-choice foundations |
| Files | present / missing | `materials/`, the sentences that name them | name real values, assets, and examples, and say when to open each |
| Patterns | bound-open / loose / missing | `pattern.*`, starting-structure files | state applies / bound / open and add a starting-structure file when opening structure matters |
| Checks | covered / partial / missing | checks/, review packet | add checks for high-risk invariants |
| Silence posture | defined / missing | cover | say when to proceed provisionally or ask |

For task-level use, gather, pull, open the named files when available, name gaps,
proceed provisionally for reversible gaps, and ask or author guidance for
consequential, irreversible, or brand-defining gaps. Never present steering
coverage as deterministic pass/fail.
