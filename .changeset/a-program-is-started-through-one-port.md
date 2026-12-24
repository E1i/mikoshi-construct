---
'mikoshi-construct': patch
---

Factory: a program that has no port of its own is started through one port, `scripts/ports/child-process.ts`. It runs a program to its end, runs it in the terminal of the caller, or starts it and goes on, and a program that cannot be started is an answer and not a thrown error. The contract commands are the first to use it; their arguments, exit codes and lines do not change.
