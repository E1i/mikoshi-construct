---
'mikoshi-construct': patch
---

Factory: `scripts/window` reads `process.env` only in its composition roots. The process entries of `tab.ts`, `pre-compact.ts` and `compact-start.ts` are now `tab-root.ts`, `pre-compact-root.ts` and `compact-start-root.ts`; the old files hand the process over to them, so the hooks start what they started before. The loop, the window heartbeat and the list of live agents take the environment from the root that calls them. `debt:env:scripts/window` falls from 6 to 0.
