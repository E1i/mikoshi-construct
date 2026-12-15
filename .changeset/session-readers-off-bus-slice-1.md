---
"mikoshi-construct": patch
---

The session entries take the bus as a port: `slot.ts`, `report.ts`, `witness-fields-backfill.ts`, `heartbeat.ts` and `handoff-check.ts` import no bus-owned file and read it through the composition root, which now lists them among its importers. The ratchet row `gate:bus` stays at 558.
