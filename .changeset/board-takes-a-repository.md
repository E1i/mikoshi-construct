---
'mikoshi-construct': patch
---

Internal: the board is given a repository instead of a database connection. `scripts/core/repositories/board-repository.ts` answers what the page and its warnings read from the bus, and `scripts/cli/board-page/board-bus.ts` opens the bus and binds it once for the command, the timer and the bench; the six files of the board in `scripts/cli` no longer import `node:sqlite`. The page, its text and its JSON, the warnings and what the bench measures are the same.
