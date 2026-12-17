---
"mikoshi-construct": patch
---

The launch node takes the bus as a port: no file of `scripts/nodes/launch/` imports a bus-owned file. The launch root binds `LAUNCH_BUS` from the composition root, the candidates, lanes, executor, host gate, withdrawal and report collection receive it as an argument, and the board, intake and the window's amend hand it to the launch readings they call.
