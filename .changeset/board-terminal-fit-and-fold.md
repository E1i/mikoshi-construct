---
'mikoshi-construct': patch
---

The board terminal fits its block like a native terminal: the grid follows the size of its screen through the official xterm fit addon, served beside xterm, and every resize of the screen or the window reaches the shell as its new columns and rows. The block folds under its own `[-] TERMINAL` header, and folding it keeps every shell. A shell now outlives its socket: the server keeps it and a bounded copy of its recent screen, pings every terminal socket and drops one that stops answering, and the page reconnects to the same shell, replays its screen, and shows each tab as live, reconnecting or lost, sending no input while the link is down. A shell is held by one page at a time: a page whose shell another page took shows it lost and does not take it back on its own, and each tab carries a close mark that ends its shell.
