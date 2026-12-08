---
'mikoshi-construct': minor
---

`construct board` with no flag, outside a window or card session, now serves the live board and the owner terminal on `127.0.0.1` prints the tokened address and opens it in the browser (`open` on macOS, `xdg-open` on Linux, with the `127.0.0.1` address as the only argument and no shell); when a live board already answers to the owner token it opens that one instead of starting a second server. `--terminal` is gone. The factory's keep-alive runs the server as the `BOARD_SERVER` daemon shown under DAEMONS and starts it again after a failed exit (an exit 0 means a live board already answers, so it is not started again), with its output sent nowhere so the token reaches no log. `board.html` on disk never carries the token and shows "open the live board" in place of `«+»`; on the live page `«+»` opens a shell with no other command. The token and same-origin checks on the page, the `board-*.js` files and the shell are unchanged.
