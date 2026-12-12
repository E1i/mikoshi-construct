---
"mikoshi-construct": patch
---

The bus treats every file under `contract/factory/` as part of the factory contract that `pnpm contract:update` rebuilds, as it already treated `contract/factory.json`. When a card tree's changes come out of a merge with a fresh `main`, a conflicting concept file takes main's version, is rebuilt and is added back into the merge commit. A concept file the rebuild writes is now counted with the factory contract it belongs to, not as an edit the session made outside its touches. `scripts/core/generated-files.ts` owns the folder as a rebuilt pathspec, and both `tree-pr.ts` and `main-merge.ts` read it from there.
