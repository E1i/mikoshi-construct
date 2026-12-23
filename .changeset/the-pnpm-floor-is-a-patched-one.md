---
'mikoshi-construct': patch
---

`init` no longer pins a pnpm open to GHSA-jg5c-8mvg-5wph. A pnpm on the path below 12.10.0, the first patched version, or none, pins 12.10.1; from 12.10.0 up the version on the path is pinned as it is. The doctor's `pnpm-floor` item follows the same rule and offers `corepack use pnpm@12.10.1`. This repository itself moves to pnpm 12.10.1, and es-toolkit is held at 1.53.1 or later (GHSA-mc5p-3gj7-h877).
