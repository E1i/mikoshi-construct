---
"mikoshi-construct": patch
---

The decisions readers take the bus as a port: `card-decisions.ts` and `decisions/index.ts`, `read.ts` and `projection.ts` import no bus-owned file, and the composition root and the process roots bind the real one. `pnpm decisions` now starts through `scripts/cli/decisions-root.ts`. The ratchet row `gate:bus` falls from 558 to 530.
