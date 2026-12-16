---
"mikoshi-construct": patch
---

The board now gets its bus reads as an injected port and no longer imports a bus-owned file. The bus reads are bound once, in `src/commands/board/bus-binding.ts`; `src/program.ts` takes that port for `construct board`, and `scripts/cli/board-root.ts` takes it for `pnpm board`, which now starts there. The board timer period comes through the page port, as its stale-tick count does. The bus panel and row shapes the board reads (`BusPanelRow`, `BusPanelQuery`, `EventRow`, `TaskRow`, `OwnerWait`) are declared in `src/commands/board/`. `readBoard` now takes the board port as its second argument. No output changes.
