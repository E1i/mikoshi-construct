---
'mikoshi-construct': patch
---

The twenty-one node sources no longer import `scripts/core/card-readings.ts`: they read cards and owner waits through `cardReadsOf(db, busCardReads(db))` and the pure SQL fragments of `scripts/core/card-reads.ts`, which gains ten reads built on its existing queries; gate:bus measures 667, unchanged.
