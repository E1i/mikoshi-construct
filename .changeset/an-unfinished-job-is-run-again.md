---
'mikoshi-construct': patch
---

A CI job that did not finish by itself opens no answer round. When a check is cancelled while its run still goes on, the update node of the factory waits for the end of the run and asks for the one re-run then, and other pull requests get their updates meanwhile. `ci.rerun` of the window also takes a job that is queued or in progress for more than 30 minutes: it cancels its run and runs it again, once, even when GitHub calls the run completed.
