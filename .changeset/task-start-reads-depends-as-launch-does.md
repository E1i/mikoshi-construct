---
'mikoshi-construct': patch
---

`task:start` judges a card's depends on the same reading as the launch node. That reading is `dependencyReadings` in `scripts/nodes/launch/dependency-readings.ts`, a leaf with no internal imports, and it counts a card archived merged or closed as merged. Both callers pass it their bus sources. A card whose depends were merged and then archived no longer loops on `start_failed`. Its witness runs without the bus core, so gate:bus stays at 667.
