---
'mikoshi-construct': patch
---

Whether a client session is alive is judged in one leaf, `scripts/ports/session-liveness.ts`: the machine session gate, the ladder watch, the answer node, task start and close read `sessionLiveness`, `isSessionAlive`, `liveSessionIn` and `liveSessionHolds` from it instead of each keeping a copy. The `overlaps:live-session` ratchet row falls from 4 to 0 and `overlaps:answer-duties` from 1 to 0.
