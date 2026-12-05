---
"mikoshi-construct": patch
---

The board draws Miko as a tree beside the DAEMONS tree, in two columns. The root names the fixer, its model and the mode chip; under it sit where, window (the version, the status chip and the handoff as `[KB / tok]`, or a dashed `NONE` with no handoff), shard (the scope, when it ends in local time and how much is left, or a dashed `NO SHARD`), the CTX and SPENT gauges, the loaded skills, and a CRAWLERS branch with the live crawlers, which at zero reads `LIVE · 0` with `FLATLINED`. Every node opens and closes with `[-]`/`[+]`, and a closed node stays closed when the board writes the section again. The handoff tokens are counted once per change of the handoff file.
