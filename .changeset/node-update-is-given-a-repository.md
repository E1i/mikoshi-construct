---
'mikoshi-construct': patch
---

Factory: the update node is given a repository instead of a database connection. `scripts/core/repositories/update-repository.ts` holds the SQL of the update candidates and names what the node asks for in `UpdateRepository`; `update-root.ts` binds it once, together with the card reads and the task operations. No file of the node imports `node:sqlite`, so the row `debt:db:scripts/nodes/update` leaves `contract/ratchet.json`. The candidates, their order, the events and their dedupe keys are the same.
