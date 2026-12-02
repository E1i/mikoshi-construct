---
'mikoshi-construct': patch
---

The supervisor no longer imports `scripts/core/card-readings.ts`. `liveness-judge`, `composition`, `heartbeat`, `derive-queues`, `wait-lifts`, `dead-ends` and `run` take their card and owner-wait reads through the module contract (`cardReadsOf(db, busCardReads(db))`, types in `scripts/core/card-reads.ts`). `CardReads` gains `cardsWithAState`, `cardsAmong`, `closedWaitIds`, `waitStatesAmong`, `openWaitEventsByCard` and `openDecisionWaitsOfCard`. The two card reads are derived from `cardsWithTheirLines`. The owner-wait reads add four SQL literals on `owner_waits` to `scripts/core/card-reads.ts` (`CLOSED_WAIT_IDS`, `WAIT_STATES_AMONG`, `OPEN_WAITS_OF_CARDS`, `OPEN_DECISION_WAITS_OF_THE_CARD`), copies of the queries `card-readings.ts` still holds for its other callers until it is deleted. A witness reads the seven supervisor files as text and fails if any of them imports `card-readings`, type-only imports included. gate:bus measures 667, unchanged.
