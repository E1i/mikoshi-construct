---
'mikoshi-construct': patch
---

Factory: the supervisor starts every program through `scripts/ports/child-process.ts`: its background processes, the build of the checkout, the heartbeat root, the sqlite3 shell of the bus snapshot, the board server, `sysctl`, `diff` and `launchctl`. The commands, their arguments, environment, log files and time limits do not change.
