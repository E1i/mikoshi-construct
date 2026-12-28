---
"mikoshi-construct": minor
---

The `window-recipes` skill that `init` writes names `construct-answer Q<N> <option>` in its rows for a question that does not close and for a conflict: every wait is answered by the owner with the number of an option. A question the window may decide is closed there by option too, with `miko request owner.wait.close --id Q<N> --answer <option>` under a decisions shard; the close with the owner's word is gone.
