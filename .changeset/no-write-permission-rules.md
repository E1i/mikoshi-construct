---
"mikoshi-construct": patch
---

A generated project's `.claude/settings.json` no longer carries `Write(...)` permission rules, allow or ask: Claude Code refused to start a session on them ("only Edit(path) rules are matched by file permission checks"). `Edit(/**)` and the `Edit` ask rules on `.claude/settings*.json` and `.claude/eddies.json` cover the same writes. Card session settings likewise grant only `Edit` on their scratch directory.
