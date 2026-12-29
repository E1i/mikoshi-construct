---
"mikoshi-construct": patch
---

The factory reaches the Claude client in one place, where clients are registered. The commands `intake`, `limit`, `mcp`, `task:start` and `task:close` and the launch node take it from there instead of importing the adapter, with no change in what they do. The ladder, the window and the release scripts still run on Claude.
