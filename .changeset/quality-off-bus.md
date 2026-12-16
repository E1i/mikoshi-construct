---
"mikoshi-construct": patch
---

The quality readers take the bus as a port: `prepush.ts`, `card-runs.ts`, `check-catalog.ts`, `check-matrix.ts` and `witness-records.ts` import no bus-owned file, and the pre-push entry and the node workers bind the real one. `checks:catalog` and `checks:matrix` now start through the pre-push entry. The ratchet row `gate:bus` falls from 578 to 565.
