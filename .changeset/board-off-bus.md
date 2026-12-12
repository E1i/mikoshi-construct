---
"mikoshi-construct": patch
---

The board now gets its bus reads as an injected port and no longer imports a bus-owned file. `src/program.ts` binds the port for `construct board`, and `scripts/cli/board-root.ts` binds it for `pnpm board`, which now starts there. The bus panel and row shapes the board reads (`BusPanelRow`, `BusPanelQuery`, `EventRow`, `TaskRow`, `OwnerWait`) are declared in `src/commands/board/`. `readBoard` now takes the board port as its second argument. No output changes.
