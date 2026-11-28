---
'mikoshi-construct': patch
---

`scripts/ports/task-start.ts` is now a composition root and leaves the ports module and its contract. The types `TaskStartDeps`, `TaskStartContract` and `TaskStartFlags` move to `scripts/ladder/brief-finish.ts`, the ladder module that uses them. Every `boundary:ports->*` row that `task-start.ts` was holding is gone from `contract/ratchet.json`, including `ports->bus` (4) and `ports->project` (1). `task:start` behaves the same.
