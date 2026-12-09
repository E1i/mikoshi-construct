---
"mikoshi-construct": patch
---

The second client's headless command runs outside the sandbox in every card session, beside browser-lab: the current Codex CLI starts a local app-server the sandbox forbids, so `codex exec` exited 1 in launch, answer and review. The role policy holds the one exclusion list; the session settings and the consumer smoke both read it, and the smoke no longer grants the second client's hosts to the sandbox, since a command outside it takes no allowed domains.
