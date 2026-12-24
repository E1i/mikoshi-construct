---
'mikoshi-construct': patch
---

Factory: the witness node is given a repository instead of a database connection. `scripts/core/repositories/witness-repository.ts` holds the SQL of its candidates, and `WitnessRepository` names what the node asks for; `witness-root.ts` binds the readings and the task operations of the executor once. No file of the node imports `node:sqlite`, so the row `debt:db:scripts/nodes/witness` leaves `contract/ratchet.json`. The candidates, their order, the events and their dedupe keys are the same.
