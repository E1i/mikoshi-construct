---
'mikoshi-construct': patch
---

A ladder stop is judged a card fall or a host fault from the session's final result and its stderr only, no longer from the whole session stream: a tool output inside the session that merely mentions `EAGAIN`, `EMFILE`, `connection refused` or `HTTP 503` no longer suppresses a real card fall. An unreadable report still records the fall.
