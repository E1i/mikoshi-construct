---
'mikoshi-construct': patch
---

The bus keeps a surviving mutation as a record of its own: it opens when a mutation survives, closes when the mutation is killed or gone, and opens again when it comes back. The record outlives its card.
