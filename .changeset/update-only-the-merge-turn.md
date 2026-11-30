---
'mikoshi-construct': patch
---

The bus updates a pull request from main only when it is the next to merge: the turn of its group, with a review pass on its head or a decision past the round limit. A move of main no longer updates a pull request that is in conflict with main, or whose dependency just merged, while it is not that turn, so it gets no new head and no CI run until its turn comes.
