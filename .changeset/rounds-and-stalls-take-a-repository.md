---
'mikoshi-construct': patch
---

Internal: the rounds, the dead ends and the stalled sessions are given a repository instead of a database connection. `scripts/core/repositories/round-repository.ts` answers the samples of the rounds, the running session of a card and the events a dead end is judged by, and appends an alarm and its clearing; `expected-time.ts`, `session-view.ts`, `dead-ends.ts` and `stalled-sessions.ts` of `scripts/supervisor` no longer import `node:sqlite`. The expected minutes, the dead ends and the stalls, the alarms and the waits with their keys, and the printed view of a session are the same.
