---
'mikoshi-construct': patch
---

Factory: the beats of the sessions and the workers of the supervisor are given repositories instead of a database connection. `scripts/core/repositories/session-beat-repository.ts` records a beat and reads the last beat of a card or a process, `scripts/core/repositories/worker-repository.ts` holds the lease of an executor, the recorded start of a worker and the handover of a generation, and the callers bind them where they hold the connection. The nine files of `scripts/supervisor` that beat, judge silence and hand a generation over import no `node:sqlite`, so the row `debt:db:scripts/supervisor` of `contract/ratchet.json` falls by 9. The beats, the leases, the alarms, the dedupe keys, the order of the handover and the silence limits are the same.
