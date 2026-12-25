---
'mikoshi-construct': patch
---

Factory: the base class of a node takes a repository instead of a database connection. `NodeRepository` names what the class asks for: the next lease, the renewal, the beat, the hold on the queue, the cursor and the events it appends; `scripts/core/repositories/node-repository.ts` binds it to the bus, and its reads of the bus live in `scripts/core/node-readings.ts`. `runNode` opens the bus, binds the repository the composition supplies and hands the root both the repository and the connection the root needs for its own bindings, so no node inherits a connection any more. The order of leasing, the beat, the drain, the idle turn and every event are the same.
