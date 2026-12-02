---
'mikoshi-construct': patch
---

`task:start` and the launch node now judge a card's depends on one reading: `dependencyReadings` next to `unsatisfiedDependencies` in `scripts/core/card-automaton.ts`, which counts a card archived merged or closed (`SATISFIED_ARCHIVED`) as merged. Each caller passes its bus sources. A card whose depends were merged and then archived no longer loops on `start_failed`. The task:start depends tests move into `scripts/tests/ports/task-start-archived-depends.test.ts`, so gate:bus stays 667.
