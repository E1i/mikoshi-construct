---
'mikoshi-construct': patch
---

Internal: the ratchet counts a file of the domain that imports the disk. A file under `scripts/policy/`, `src/card/`, `src/model/` or `src/presets/` that imports `node:fs`, `fs`, `node:fs/promises` or `fs/promises` owes `debt:fs`. The count is zero, so the first such import is refused and named by its file.
