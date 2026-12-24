---
'mikoshi-construct': patch
---

Factory: the answer, launch, merge and witness nodes start every program through `scripts/ports/child-process.ts`. The port now also tells when a program exited apart from when its streams closed, and runs a program in the terminal under a time limit. The commands, their arguments, environment, log files and time limits do not change.
