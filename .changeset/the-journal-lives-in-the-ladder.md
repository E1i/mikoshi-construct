---
'mikoshi-construct': patch
---

Factory: `journal.ts` moves from `scripts/core` to `scripts/ladder`, the module that declares it, so the core no longer imports the ladder through it. The lines, the events and the texts are the same.
