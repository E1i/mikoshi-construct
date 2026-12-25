---
"mikoshi-construct": patch
---

Factory: `scripts/supervisor` reads `process.env` only in its `*-root.ts` files. `construct-factory`, `pnpm bus:bg`, `pnpm bus:run`, `pnpm bus:review:bg`, `pnpm bus:agent`, the reducer thread and the session heartbeat now start from `start-root`, `supervisor-root`, `run-root`, `review-bg-root`, `install-root`, `reducer-thread-root` and `heartbeat-root`, and everything below takes the environment as an argument. The commands and the installed keep-alive stay the same, and a bus started from the old entry files is still recognised as running. `debt:env:scripts/supervisor` leaves `contract/ratchet.json`.
