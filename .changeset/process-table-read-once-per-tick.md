---
'mikoshi-construct': patch
---

The process table is read once per tick, by the supervisor. The supervisor is the only bus process that runs `ps -Ao pid=,ppid=,pgid=,lstart=,args=`. Reads within a second of each other share one listing, and each listing is written atomically to `processes.json` in the machine directory, beside `vitals.json`. Every node now reads liveness and identity from that snapshot through the process-table port: the per-tick identities every node gets, the answer and review child records, the launch session and group checks, the restart chain checks, and the stalled-session sweep. None of them spawns `ps`. A snapshot older than two ticks (120 s), missing or malformed reads as unreadable, so no holder is judged dead from it. A child spawned after the last snapshot is identified from its spawn: a detached launch session leads its own group, and an answer or review session joins its spawner's group, with the spawn time as its start.
