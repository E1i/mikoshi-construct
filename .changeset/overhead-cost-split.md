---
'mikoshi-construct': patch
---

`overheadOf` now returns each part of a card's time separately: `workMs`, `gatesMs`, `reviewMs`, `answerMs`, `waitMs` and `ciMs`. `workMs`, `pipelineMs` and `totalMs` are unchanged. `shapeDays` sums each part per day and shape, and a `ShapeDay` carries `normMs`, the owner's time norm for the size: 15 min for XS, 30 min for S, and `null` for M and L, which have no norm. The board's `OverheadSplit` and `OverheadReading` carry the same parts and norms. `pnpm board:bench` times the board build for the `full` and `cards` plans on a temporary copy of the bus snapshot, prints p50 and p95 per plan, and with `--against <file>` exits non-zero when a plan's p95 is more than 10% above the earlier run.
