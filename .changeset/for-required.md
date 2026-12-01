---
"@design-intelligence/ghost": minor
---

Breaking: every node needs a `for` line. A missing or blank `for` is a schema error, so `ghost validate` fails and `ghost gather` and `ghost pull` skip the node and report it; the `node-for-missing` warning is gone.
