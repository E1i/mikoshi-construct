---
'mikoshi-construct': patch
---

Factory: `bus-nodes.json` now names every bus node whoever started it. A node started by `bus:bg` or `miko`, launch among them, a review worker started by `bus:review:bg` and the supervisor itself are recorded with their pid, as a node the supervisor starts already was. A node whose start first rebuilt the checkout is recorded too: its pid was missed before, because the build lines came ahead of it.
