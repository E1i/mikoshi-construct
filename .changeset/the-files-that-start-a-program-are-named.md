---
'mikoshi-construct': patch
---

Factory: the twelve files that import `node:child_process` outside `scripts/ports/` are named one by one in `scripts/contract/debt-counters.ts`, and the four `debt:spawn:*` rows leave `contract/ratchet.json`. Any other file that starts a program outside the ports is refused as growth from zero, and a named file that is gone or starts no program any more is red, so a dead name has to leave the list.
