---
'mikoshi-construct': patch
---

Factory: the start of a task moves from `scripts/ports/task-start.ts` to `scripts/ladder/task-start.ts`, the folder of the ladder it belongs to. It stays a composition root, and every importer takes it from the new path. Nothing changes in what it checks, writes or prints.
