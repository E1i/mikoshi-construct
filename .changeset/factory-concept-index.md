---
"mikoshi-construct": patch
---

`contract/factory.json` is now only the index of the files in `contract/factory/`: it names every concept file by section and holds no contract data. The contract is read from the concept files, and the package ships that folder. A package or a ref that still carries the whole file is read from it where the version and ratchet checks compare against an older state.
