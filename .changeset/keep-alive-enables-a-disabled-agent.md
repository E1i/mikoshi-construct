---
"mikoshi-construct": patch
---

`construct-factory` enables its keep-alive agent before it loads it, so an agent disabled in launchd no longer fails with `launchctl bootstrap` exit 5. A reload prints in one line what it did: enabled the agent, unloaded a loaded one, loaded it. When `launchctl` refuses both the enable and the bootstrap, the failure line carries both reasons.
