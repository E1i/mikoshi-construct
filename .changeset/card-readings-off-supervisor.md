---
'mikoshi-construct': patch
---

The supervisor no longer imports `scripts/core/card-readings.ts`. `liveness-judge`, `composition`, `heartbeat`, `derive-queues`, `wait-lifts`, `dead-ends` and `run` take their card and owner-wait reads through the module contract (`cardReadsOf(db, busCardReads(db))`, types in `scripts/core/card-reads.ts`). `CardReads` gains `cardsWithAState`, `cardsAmong`, `closedWaitIds`, `waitStatesAmong`, `openWaitEventsByCard` and `openDecisionWaitsOfCard`. The owner-wait reads keep the SQL they had in `card-readings.ts`, and the two card reads are derived from `cardsWithTheirLines`, so no new SQL literal reads a bus table. A witness reads the seven supervisor files as text and fails if any of them imports `card-readings`, type-only imports included. gate:bus measures 667, unchanged.
