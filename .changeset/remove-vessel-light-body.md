---
"@design-intelligence/ghost": minor
---

Breaking: removes `ghost init --body vessel-light` and the `body` option of `initGhostPackage`; both always scaffold the starter package, so drop `body` from any calls.
