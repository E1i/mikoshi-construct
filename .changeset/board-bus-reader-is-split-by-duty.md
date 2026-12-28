---
'mikoshi-construct': patch
---

The board's reader of the bus is split by duty. The windows and sessions with their beats, and the cards with their lanes and slots, each have a file of their own beside `src/commands/board/bus.ts`, which keeps the shapes, the open tasks and the facts of the board. Nothing changes in what the board shows, in its text or in `--json`.
