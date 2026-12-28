---
"mikoshi-construct": patch
---

release: Codex is optional in the consumer smoke. The `codex-exec` step still runs in every role, but its failure, whatever the cause, no longer makes the smoke red: the status is `success` and names `codex-exec` as not checked, and the verdict lines carry each role with the real reason, such as the usage limit message. The required steps are judged as before, and a run in which no required step ran is never green.
