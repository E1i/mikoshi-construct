---
"mikoshi-construct": patch
---

The board draws DAEMONS as a tree. The head reads `INSTALLED · N` and adds a dashed `0 LOADED` chip when no daemon is loaded. Each daemon is one row with a small horizontal bay holding its SD card turned on its side: a loaded card sits fully in with its LED lit, a sleeping one sticks out of the slot with its LED off. The row shows the daemon's name, its state and its mutation count, and opens to its mutations only; the hover pane on the card still names the daemon, its state, its description and its mutations.
