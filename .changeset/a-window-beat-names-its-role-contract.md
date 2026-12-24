---
'mikoshi-construct': patch
---

Factory: `window.heartbeat` names the role contract its window was started with: `role`, `role_version` and `instruction_sha`, or `instruction_unread` with the reason when the instruction could not be read. The loop takes the stamp before it starts the window, so an instruction changed later does not change the beats of a live window. A window started without the loop beats without these keys.
