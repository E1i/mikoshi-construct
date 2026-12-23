---
'mikoshi-construct': patch
---

Factory: the restart node is given repositories instead of a database connection. `scripts/core/roles.ts` owns the table `roles`, its folds and its readings, and `RoleRepository` and `ChainRepository` name what the node asks for; `restart-root.ts` binds them once. No file of the node imports `node:sqlite`, so the row `debt:db:scripts/nodes/restart` leaves `contract/ratchet.json`. The events, their dedupe keys and the rows are the same.
