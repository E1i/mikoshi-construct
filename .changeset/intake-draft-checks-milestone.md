---
'mikoshi-construct': patch
---

`construct intake` now refuses a draft card whose milestone is not in the repository's milestone list, with the same refusal `intake --admit` and `task:start` give, so a card intake parks is one `task:start` accepts.
