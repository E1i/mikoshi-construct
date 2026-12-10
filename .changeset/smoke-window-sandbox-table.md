---
"mikoshi-construct": patch
---

Every role session now reads one capability → sandbox rule table: the second client (`codex exec *`) runs outside the sandbox and `gh` verifies TLS through `trustd` in launch, answer, review and the window, and a generated repository's `.claude/settings.json` carries both rules. The consumer smoke reads the transcript of the session it started even when the client named the session itself, and reports a session that worked with no readable call as a reading defect, not as a command that never ran.
