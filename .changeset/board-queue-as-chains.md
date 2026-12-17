---
'mikoshi-construct': patch
---

The live board has a QUEUE panel: the launch lanes as a text tree, in the order their cards start. A waiting card says which card and which file it waits for, or which cards it depends on. A lane with a running card is open; every other lane is folded into one line with its reason. The tree comes from events the board already reads, with no further bus query.
