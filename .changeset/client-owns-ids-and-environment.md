---
"mikoshi-construct": patch
---

The names a client puts into an environment come from its adapter. A session gets only the variables of the client it runs on, so a Codex session keeps `CODEX_HOME` and carries nothing of Claude, and a witness drops the variables of both. `owner:say`, `owner:answer`, `decisions:add` and `decisions:drop` now refuse inside a session of either client, so an agent running on Codex no longer passes as the owner.
