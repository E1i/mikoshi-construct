---
'mikoshi-construct': patch
---

Internal: the board of a window, its plan and its counts are given a repository instead of a database connection. `scripts/core/repositories/plan-repository.ts` is the way of the plan fold to the tables of the plan, and `scripts/core/repositories/window-board-repository.ts` answers what the board, the overhead of the cards in flight, the measure of the cards and the counts of the queues read; `board.ts`, `plan-folds.ts`, `card-measure.ts` and `window.ts` of `scripts/window` no longer import `node:sqlite`. The text and the JSON of the board, the exported plan, the counts and the tables a replay builds are the same.
