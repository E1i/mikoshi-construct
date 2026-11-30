---
'mikoshi-construct': patch
---

Internal: the known-site ratchet (sort, unrecorded, stale over a key) has one home in `scripts/core/known-sites.ts`; the projection-write and liveness-site checks bind it with their own key instead of keeping their own copies. No command's behaviour or output changes.
