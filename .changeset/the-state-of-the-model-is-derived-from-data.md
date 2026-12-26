---
'mikoshi-construct': patch
---

Internal: the state of a claim, a hypothesis and a node is derived from what a reader answers. `evaluateFacts` and `deriveModelState` take a `RepositoryFiles` in place of the root, and `src/model/state.ts` imports `node:fs` no more; the doctor, the graph, the atlas and `init` make the reader and pass it. Every state and every message is the same.
