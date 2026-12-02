---
'mikoshi-construct': patch
---

The intake readers no longer import `scripts/core/card-readings.ts`. `cardContract` takes a card's last heartbeat through the module contract (`cardReadsOf(db, busCardReads(db))`, types in `scripts/core/card-reads.ts`). `busHeldCards` builds the held-card map from that contract's cards and the bus's card ids in events. A witness reads `scripts/intake/bus-intake.ts` and `scripts/intake/card-contract.ts` as text and fails if either imports `card-readings`, type-only imports included.
