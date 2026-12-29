---
"mikoshi-construct": patch
---

One table now says which model strength and effort each factory role asks for, and the client's adapter turns that into a model or refuses. With nothing configured, every role gets the model it got before. The `model` of the `client` record in `construct.json` now takes effect for every role: launch, answer, review, the ladder, its Ghosts and the window; for review, `CONSTRUCT_REVIEW_MODEL` and `reviewModel` of `limit.json` still come first. A recorded model the client does not offer, or an effort it cannot carry, is refused instead of silently dropped. The bus events of a session's start, continuation, heartbeat and review carry `asked_model` and `asked_effort`, with `client-default` when none was asked.
