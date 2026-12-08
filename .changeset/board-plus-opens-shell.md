---
'mikoshi-construct': minor
---

`construct board` with no flag, outside a window or card session, now serves the live board and the owner terminal on `127.0.0.1` and prints the tokened address to open; when a live board already answers to the owner token it prints that one's address instead of starting a second server. `--terminal` is gone. The factory's keep-alive runs the server as the `BOARD_SERVER` daemon shown under DAEMONS and starts it again after an exit, with its output sent nowhere so the token reaches no log. `board.html` on disk never carries the token and shows "open the live board" in place of `«+»`; on the live page `«+»` opens a shell with no other command. The token and same-origin checks on the page, the `board-*.js` files and the shell are unchanged.
