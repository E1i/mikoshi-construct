---
'mikoshi-construct': patch
---

Factory: the merge node is given a repository instead of a database connection. `scripts/core/repositories/merge-repository.ts` holds its one SQL statement and names what the node asks for in `MergeRepository`; `merge-root.ts` binds it, the card reads, the shards and the task operations once. No file of the node imports `node:sqlite`, so the row `debt:db:scripts/nodes/merge` leaves `contract/ratchet.json`. The candidates, the denials, the events and their dedupe keys are the same.
