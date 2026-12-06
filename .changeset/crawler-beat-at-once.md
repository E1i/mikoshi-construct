---
'mikoshi-construct': patch
---

A crawler reaches the board within a poll of the window watch instead of up to five minutes late: when the window's subagent journal changes on a SubagentStart or a SubagentStop, the watch writes an extra window.heartbeat at once, with the same fields as the scheduled one. The five-minute schedule is unchanged, and a beat lost to a locked bus is retried on the next poll.
