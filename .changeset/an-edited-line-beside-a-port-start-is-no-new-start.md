---
'mikoshi-construct': patch
---

Factory: the merge rule `unsandboxed_command` no longer takes an edited line for a new start. A start through `scripts/ports/child-process.ts` is the same start when its file, method, program and arguments are the same, so an edit of its environment or another option does not send the merge to the owner. The program and the arguments are read over all lines of the call, so a change below the opening line now goes to the owner too.
