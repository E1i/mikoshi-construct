---
"mikoshi-construct": patch
---

What a session used is read in one place, through its client. The board, the heartbeats, the answer and launch nodes and `miko:exit` all find the transcript the same way, under `CLAUDE_CONFIG_DIR` when it is set, so a card session kept there is resumed instead of started again. A value the client did not report is recorded as not measured, with the reason, and no longer as zero or an empty list.
