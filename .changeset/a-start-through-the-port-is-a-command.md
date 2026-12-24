---
'mikoshi-construct': patch
---

Factory: the merge rule `unsandboxed_command` sees a program started through `scripts/ports/child-process.ts`. A new start through the port goes to the owner, and the refusal names the file and the line. Starts that replace direct `node:child_process` calls removed from the same file are covered one for one and are not new commands.
