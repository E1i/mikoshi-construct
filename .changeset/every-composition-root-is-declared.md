---
"mikoshi-construct": patch
---

Factory: every file named `*-root.ts` is a declared composition root of the module graph. The roots that were counted as ordinary files of a module — five commands of `scripts/cli`, the eight nodes, the owner inbox, the backfill of the witness fields, the reduce, report, slot and heartbeat roots of the supervisor, and the run root of `scripts/scratch` — are now in `COMPOSITION_ROOTS`, no module owns them, and `every-root-is-declared.test.ts` fails when a new root is added without being declared. What the roots do does not change.
