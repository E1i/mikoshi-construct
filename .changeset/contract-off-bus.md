---
'mikoshi-construct': patch
---

The factory contract builder no longer imports the bus. It reads the bus table list, the card version, the card version key and the unrecorded version from the source text of the modules that own them, so `contract/factory.json` keeps the same values and the factory contract files gain no edge into the bus core.
