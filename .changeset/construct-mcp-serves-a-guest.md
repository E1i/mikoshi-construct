---
"mikoshi-construct": minor
---

`construct-intake mcp` serves an MCP client over stdio with five tools: take a card, read its rules, run the check, hand in the evidence, ask a question. Each tool is a call the factory already had. It serves a checkout of the factory and refuses elsewhere; the published `construct mcp` holds no port to a bus, so it refuses with exit `2` and names `construct-intake mcp`.
