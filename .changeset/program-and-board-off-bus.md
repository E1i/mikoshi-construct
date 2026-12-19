---
"mikoshi-construct": patch
---

The command definitions move out of `src/program.ts` into `src/command-tree.ts`, which takes the board bus as a parameter and imports no bus-owned file; `src/program.ts` keeps only the binding. The contract generator, `pnpm intake` and `pnpm mutate` build their commands from the new module. The holds reader of the watch and the board, and the board page timer, take their bus reads as a parameter too, and the board thread of `bus:run` starts at `scripts/cli/board-root.ts`. No command, flag, help text or output changes.
