---
"mikoshi-construct": patch
---

The restart, update and witness nodes take the bus as a port: no file of `scripts/nodes/restart/`, `scripts/nodes/update/` or `scripts/nodes/witness/` imports a bus-owned file. Each worker reads its bus from the composition root and hands it down as an argument, and the window passes the role writes to the role functions the same way.
