---
'mikoshi-construct': patch
---

Factory: the duty of the launch node is split by duty. The watch over running sessions, the verdict on an ended one, its questions and its publication each have a file of their own beside `scripts/nodes/launch/launch-worker.ts`, which keeps the queue and wires the parts. Nothing changes in the events, the order of the stops or the starts.
