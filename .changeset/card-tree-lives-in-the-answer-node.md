---
'mikoshi-construct': patch
---

Factory: `card-tree.ts` moves from `scripts/ports` to `scripts/nodes/answer`, the module that declares it, so no port imports the answer node through it. The composition roots of the answer and update nodes read the environment and pass it to `realCardTrees`. The trees, the sessions and the events are the same.
