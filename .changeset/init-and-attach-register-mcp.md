---
"mikoshi-construct": minor
---

`construct init --mcp` and `construct attach --mcp` register the MCP server `construct-intake mcp`; without the flag nothing is written. `init` adds the server `construct` to `.mcp.json` for Claude Code and to `.cursor/mcp.json` for Cursor, and records the choice in `construct.json`. `attach` adds it to an untracked `.mcp.json`, and `detach` takes it out again. Your own servers stay, and a server you already named `construct` is never replaced. A file that is not strict JSON is left as it is, with the reason.
