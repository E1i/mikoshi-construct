---
'mikoshi-construct': minor
---

The board terminal server takes a WebSocket on `/shell/<id>` beside `POST /shell`, on the same 127.0.0.1 listener. The upgrade passes the same checks in the same order: a window or card session's marks are refused with 403, a request without the owner token with 401, and an id no shell was opened under with 404; only then is the socket accepted and handed to that shell. Opening a shell is now asynchronous, and a shell that fails to open answers 500. This build still carries no terminal, so `POST /shell` answers 501 and no socket is accepted.
