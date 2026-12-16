---
"mikoshi-construct": patch
---

The window readers take the bus as a port: `board.ts`, `operator-work.ts`, `plan-export.ts`, `tab.ts`, `window-agents.ts` and `window-prs.ts` import no bus-owned file and receive their reads from the caller, and the entries `card-measure.ts`, `handoff-write.ts` and `window-subagents.ts` take the real bus from the composition root. The ratchet row `gate:bus` stays at 530: the window row frees its test once all three window slices are merged.
