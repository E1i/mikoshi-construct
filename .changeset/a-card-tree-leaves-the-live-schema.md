---
'mikoshi-construct': patch
---

Factory: code that runs from a linked git worktree, such as the tree of a card, no longer changes the schema of a live bus. It opens the bus as it is and names the missing tables and columns in one line on stderr; the bus of main adds them once the card has merged. The main checkout and an installed package upgrade their bus as before.
