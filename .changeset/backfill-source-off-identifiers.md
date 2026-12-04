---
'mikoshi-construct': patch
---

`BACKFILL_SOURCE` moves from the bus-owned `scripts/core/identifiers.ts` to `scripts/ports/identifier-shapes.ts`; `scripts/core/queue.ts` and `scripts/core/backfill-source.ts` import it from there, and `backfill-source.ts` keeps re-exporting it, so the card module no longer reaches into the bus for it. gate:bus measures 667, unchanged.
