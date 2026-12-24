---
'mikoshi-construct': patch
---

Internal: the readings that choose the next card to launch are given a repository instead of a database connection. `LaunchRepository` in `scripts/core/repositories/launch-repository.ts` names what the candidates, the lanes, the dependency alarms, the release scope, the withdrawals and the host gate ask of the bus; the composition and the callers bind it once each. None of the six files imports `node:sqlite`, so `debt:db:scripts/nodes/launch` in `contract/ratchet.json` falls from 10 to 4. The candidates and their order, the lanes, the alarms, the waits and the dedupe keys are the same.
