---
"mikoshi-construct": minor
---

`construct limit` takes `--sessions`, `--workers`, `--load-per-core` and `--review-model`. The published `construct` names `construct-intake limit` for them, which writes `limit.json` and logs each change on the bus with who made it (`owner` from a terminal, `miko` from a window session). The review model moves from `CONSTRUCT_REVIEW_MODEL` into `limit.json`, and the variable now only overrides it. The board shows the limits as a CONFIG tree under DAEMONS, and a click on a row puts the matching `construct-intake limit` command into the board terminal's prompt.
