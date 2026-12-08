---
'mikoshi-construct': patch
---

`construct doctor` reads the window handoff's STATUS line through `statusOf` in `scripts/core/handoff-status.ts` instead of its own copy of the pattern, so the handoff STATUS line has one reader and the `overlaps:handoff-status` ratchet row falls from 2 to 0.
