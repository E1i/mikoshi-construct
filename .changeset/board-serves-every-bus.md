---
'mikoshi-construct': patch
---

One live board server now serves every bus on the machine. `construct board` run from any repository opens that repository's board (`?repo=<id>`) on the running server, not the board of whichever repository raised it. With more than one live bus the header shows `[v]`, which opens a list of buses with each one's open owner waits. The board terminal opens in the folder of the repository the tab shows, and a reloaded or auto-updated tab keeps its terminal: the page keeps the token in the tab's sessionStorage, which closing the tab forgets.
