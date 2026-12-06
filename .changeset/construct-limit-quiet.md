---
'mikoshi-construct': patch
---

cli: `construct limit --quiet on|off` writes a `quiet` flag into the machine-wide `limit.json`, keeping every other limit in the file; a file without it reads as off. Nothing reads the flag yet: the window's wake filter that does lands with a separate change.
