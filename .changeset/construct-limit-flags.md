---
"mikoshi-construct": minor
---

`construct limit` takes `--sessions`, `--workers`, `--load-per-core` and `--review-model`, each change an event on the bus naming who changed it; the review model moves from `CONSTRUCT_REVIEW_MODEL` into `limit.json`, and the variable now only overrides it. The board shows the limits as a CONFIG tree under DAEMONS, and a click on a row puts the matching `construct limit` command into the board terminal's prompt.
