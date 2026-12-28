---
'mikoshi-construct': patch
---

Factory: the close node is given a repository instead of a database connection. `scripts/core/repositories/close-repository.ts` names what the node asks for in `CloseRepository`; `close-root.ts` binds it once, together with the card reads that still take a connection, and `task:close` and the release evidence bind it to the bus file they open. No file of the node imports `node:sqlite`, so the row `debt:db:scripts/nodes/close` leaves `contract/ratchet.json`. The candidates, the events, their dedupe keys, the freed trees and probes and the alarms over the budget are the same.
