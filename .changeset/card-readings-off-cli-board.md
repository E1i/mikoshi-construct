---
'mikoshi-construct': patch
---

The board and the card command no longer import `scripts/core/card-readings.ts`. Card reads now go through a module contract: `scripts/core/card-reads.ts` holds the `CardReads` interface and its row types and imports nothing from the bus, and `busCardReads(db)` in `scripts/core/bus-readings.ts` supplies the event and task reads. The board's composition root wires the two together. A witness reads the eight importers as text and fails if any of them imports `card-readings`, type-only imports included.
