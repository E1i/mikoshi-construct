---
'mikoshi-construct': patch
---

Factory: the worker of the launch node is split by duty. What ends a session or a start, and what goes on with a card after a limit or a handoff, each have a file of their own beside `scripts/nodes/launch/launch-worker.ts`, which keeps the order of one tick, the questions, the publishing and the start of a card. Nothing changes in the duties, the events, the leases or the time limits.
