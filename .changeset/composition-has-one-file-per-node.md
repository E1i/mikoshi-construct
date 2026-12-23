---
'mikoshi-construct': patch
---

Factory: the bindings of the update, witness, merge, close, review, launch and answer nodes each have a file of their own, `scripts/supervisor/composition-<node>.ts`, and `composition.ts` only assembles them. The cards of two nodes no longer change the same file. Behaviour does not change.
