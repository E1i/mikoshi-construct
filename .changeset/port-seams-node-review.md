---
"mikoshi-construct": patch
---

The review node takes the bus as a port: no file of `scripts/nodes/review/` imports a bus-owned file. The review worker reads `REVIEW_BUS` from the composition root and hands it to the executor, the reviewer, the depth sources, the tail intake and the pull request writers as an argument.
