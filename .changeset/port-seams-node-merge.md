---
"mikoshi-construct": patch
---

The merge node takes the bus as a port: no file of `scripts/nodes/merge/` imports a bus-owned file. The merge worker binds `MERGE_BUS` from the composition root, and the merge candidates read the bus through the reads that travel inside the rules they are handed.
