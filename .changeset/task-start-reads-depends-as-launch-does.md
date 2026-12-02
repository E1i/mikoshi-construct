---
'mikoshi-construct': patch
---

`task:start` judges a card's depends on the launch node's own reading: `dependencyReadings` in `scripts/nodes/launch/launch-candidates.ts`, which counts a card archived merged or closed as merged. `task:start` no longer builds a reading of its own. A card whose depends were merged and then archived no longer loops on `start_failed`. No ratchet row grows.
