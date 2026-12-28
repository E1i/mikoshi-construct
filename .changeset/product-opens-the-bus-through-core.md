---
'mikoshi-construct': patch
---

Internal: no file of `src/` imports `node:sqlite`. `scripts/core/read-only-bus.ts` opens a bus file for reading only and gives the type of what it opens; the cost command takes both from there and exports them as before. The liveness of the factory asks for the newest event of a type by the path of the bus, with no connection. `registerCardFunctions` lives in `scripts/core/card-functions.ts` and is given the grammar of a card. The rows `debt:db:src/card` and `debt:db:src/commands` leave `contract/ratchet.json`. The output of `cost`, `doctor` and `board` is the same, and the build still carries no writer of the bus.
