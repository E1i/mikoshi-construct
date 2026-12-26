---
'mikoshi-construct': patch
---

Factory: the file of the owner's decisions is read, written and locked through `scripts/ports/decisions-disk.ts`. The projection and the writer of the decisions import no `node:fs`; the supervisor passes them the port. The text of the file, its numbers and the wait for the lock stay as they were.
