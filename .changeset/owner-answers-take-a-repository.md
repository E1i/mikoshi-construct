---
'mikoshi-construct': patch
---

Internal: the answers of the owner are given a repository instead of a database connection. `scripts/core/repositories/owner-answer-repository.ts` answers the open waits, the wait an answer names, the moves asked of the owner and the owner inbox; `answer-process.ts`, `inbox.ts` and `shell-bus.ts` of `scripts/owner` and `decisions-add-root.ts` of `scripts/cli` no longer import `node:sqlite`. The words the owner types, the printed lines and the exit codes are the same.
