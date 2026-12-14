---
"mikoshi-construct": patch
---

The launch node's tree-pr step tells whether a card tree carries the factory contract from `contract/factory/index.json`, the root concept file of that contract. It falls back to `contract/factory.json` for a tree cut before the concept files. The rebuild it runs and the files it commits do not change.
