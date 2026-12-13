---
"mikoshi-construct": patch
---

The plan gate on the board now reads `contract/ratchet.json` of the repository the board reads. The plan line lists every violation row above 0 with its value (`ratchet: gate:bus 3, parts-undeclared 2`), or `ratchet: every row 0`; `threshold` and `lines-scope:*` are parameters and are never listed or counted. The gate is due only when no card is left and every violation row is 0. A missing or unreadable `contract/ratchet.json` shows as such on the line and keeps the gate open.
