---
"mikoshi-construct": patch
---

The policy rules take their bus reads as a value: `policy.ts`, `shards.ts`, `shard.ts` and `round-limit-decision.ts` import no bus-owned file, and the composition root binds the real reads. The merge, close and round rules do not change. `pnpm shard` now starts through `scripts/cli/shard-root.ts`. The ratchet row `gate:bus` falls from 530 to 516.
