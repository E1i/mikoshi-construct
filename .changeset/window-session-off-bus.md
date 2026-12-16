---
"mikoshi-construct": patch
---

The window session loop takes the bus as a port: the twelve files of `scripts/window/` behind `watch`, `turn-watch`, `loop`, `exit` and `window` import no bus-owned file. The five entries read `WINDOW_SESSION_BUS` from the composition root, and the cursor store, the window heartbeat, the window session ends and the role records receive their reads and writes as arguments.
