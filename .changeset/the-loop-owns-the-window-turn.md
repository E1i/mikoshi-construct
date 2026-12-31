---
"mikoshi-construct": patch
---

The window can run on Codex. `miko` starts each turn itself, inside our fence: a bus event that wakes the window, or a line typed in the terminal of the loop, starts the next turn, and the session is resumed until its context reaches the line. The logins of `gh` and `git` stay closed inside that fence. On Claude nothing changes: the same interactive session, commands and wake. `miko --tab` stays on Claude.
