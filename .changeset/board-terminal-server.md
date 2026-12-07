---
'mikoshi-construct': minor
---

`construct board --terminal <port>` starts the board terminal server: bound to 127.0.0.1 only, it admits a request only with the owner token in `~/.construct-owner/board-terminal.token` (written for the owner alone on the first start), refuses with 403 any request carrying a window or card session's marks, and refuses to start inside such a session. A shell is asked for only by an admitted `POST /shell`; this build carries no terminal yet, so that request answers 501 and starts nothing. A port of 0, or none, lets the system choose. The security invariant on spawns gains its one exception for the owner's shell behind this server, and the lint policy lets only `src/commands/board/pty.ts` import `node:child_process` for it.
