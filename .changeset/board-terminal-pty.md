---
'mikoshi-construct': minor
---

The board terminal now opens a real shell. `construct board --terminal` answers an admitted `POST /shell` by opening your default shell — `$SHELL` on macOS and Linux (`/bin/sh` when it is unset), PowerShell or `%ComSpec%` on Windows — in the folder the server was started in, through `node-pty`, and the WebSocket on `/shell/<id>` carries its bytes both ways. `node-pty` is an optional dependency, loaded only when a shell is asked for; without it the request still answers 501 and the board names the install line. The Miko block draws the terminal: a tab strip with `+`, a tab per shell named by its folder, a short HELP of `construct say` examples, and, with no terminal running, a dim NO SHELL plate. The page loads the xterm script only when a shell opens.
