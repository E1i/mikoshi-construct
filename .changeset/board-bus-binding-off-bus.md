---
"mikoshi-construct": patch
---

The board's bus binding no longer imports the bus core: `src/commands/board/bus-binding.ts` exports only `boardBusBindingOf(readings)`, which takes the bus readings as a port, and the two composition roots, `src/program.ts` and `scripts/cli/board-root.ts`, each bind `BOARD_BUS` with the real bus readings. `src/program.ts` is the only file under `src/` that imports a bus-owned file, and the published CLI reaches the same bus file it reached before.
