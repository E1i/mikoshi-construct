---
"mikoshi-construct": patch
---

The test-run selector reads the list of global files from `contract/factory/globals.json`, the concept file of the factory contract's globals section, instead of opening the whole `contract/factory.json`. The files it lists and the full run each of them takes do not change.
