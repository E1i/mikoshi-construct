---
'mikoshi-construct': patch
---

Factory: the code that says a window is alive is given a repository instead of a database connection. `scripts/core/repositories/window-presence-repository.ts` answers the live loops, the beats of the windows of a repository, the open cards of the window and the events since a moment, and records the claim and the end of a loop, the beat of a window and of its subagents; the roots of the window and the supervisor bind it where the bus is opened. Six files of `scripts/window` import no `node:sqlite`, so the row `debt:db:scripts/window` of `contract/ratchet.json` falls by 6. The claim of the loop, the other live windows, the beat schedule, the events and their dedupe keys are the same, and a window works on when the bus cannot be read.
