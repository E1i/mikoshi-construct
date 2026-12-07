---
'mikoshi-construct': patch
---

`BUSY_TIMEOUT_MS`, `DECISION_IN_FORCE`, `DECISION_ARCHIVED` and the `BusEvent` interface move from the bus-owned `scripts/core/db.ts` into a new leaf `scripts/ports/bus-shapes.ts`, and `prOf` from `scripts/core/identifiers.ts` into `scripts/ports/identifier-shapes.ts`. `db.ts` and `identifiers.ts` import them from there and keep re-exporting them, so no importer changes yet; values and types are unchanged.
