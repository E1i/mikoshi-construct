---
'mikoshi-construct': patch
---

Factory: `pnpm decisions:drop D-N [D-M ...] [--reason "<why>"] [--yes]` lets the owner end any decision in force, with a card or without. It runs only in the owner's own shell; on its next tick the bus writes `decision.expired` with the reason `dropped` in the owner's name and deletes the row. A number that is not in force is named and does not stop the others. A decision a mechanism uses stays in force without `--yes`, and the command says what would stop.
