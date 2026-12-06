---
'mikoshi-construct': patch
---

The module graph describes the inner structure of a module: a module may declare its parts in order, and the check holds them to the same laws one level down — no import from a lower part into a higher one, no cycle between parts, a part reached only through its contract, every file of the module in exactly one part. `ladder`, `node-launch`, `window` and `session` declare their parts, the type `ExitReason` moves to `scripts/core/places.ts` to cut the one file cycle between parts, and a composition root now reaches a decided module only through its contract.
