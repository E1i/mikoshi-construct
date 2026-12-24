---
'mikoshi-construct': patch
---

Factory: the `ghost.line` of a task names the role contract its Ghost session was started with: `role`, `role_version` and `instruction_sha`, or `instruction_unread` with the reason when the instruction could not be read. The stamp is taken before the session starts and is the one the session beats under. A task that started no session writes null in `role`, `role_version` and `instruction_sha`.
