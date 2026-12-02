---
'mikoshi-construct': patch
---

`task:start` judges a card's depends on the same reading as the launch node: `dependencyReadings` in `scripts/core/card-automaton.ts`, which counts a card archived merged or closed as merged. Both callers pass it their bus sources. A card whose depends were merged and then archived no longer loops on `start_failed`.
