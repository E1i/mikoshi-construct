---
'mikoshi-construct': patch
---

Factory: the waits of cards and the queues of the nodes are given repositories instead of a database connection. `scripts/core/card-wait-rows.ts` owns the SQL that writes the table `owner_waits`, `scripts/core/repositories/wait-repository.ts` names what the waits ask for, and `scripts/core/repositories/queue-repository.ts` holds the readings of the queues and of the chains of cards; the composition binds them. `alarm-clears.ts`, `card-waits.ts`, `wait-lifts.ts`, `release-waits.ts` and `derive-queues.ts` import no `node:sqlite`, so the row `debt:db:scripts/supervisor` of `contract/ratchet.json` falls by 5. The candidates, their order, the waits, the alarms and the dedupe keys are the same.
