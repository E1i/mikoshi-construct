---
'mikoshi-construct': patch
---

Factory: the checks before a push start the dependency reader, vitest, eslint and the bump of the contract through the one port, `scripts/ports/child-process.ts`. Their commands, arguments, folders, exit codes and lines do not change. A dependency reader that cannot be started, or that is cut short, now says so instead of failing on an output it never gave. The port can run a program in the terminal without handing it the input of the caller.
