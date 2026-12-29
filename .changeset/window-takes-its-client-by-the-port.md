---
"mikoshi-construct": patch
---

The window commands and hooks (turn watch, compaction start and insurance, `miko:watch`, `bus:request`, `miko:exit`, `handoff:write`) take their client from the `client` record in `construct.json` for the role `window` instead of building Claude themselves. The window still runs on Claude: a record that names a client with no window is refused, and the refusal names the cure, `roles.window: claude`. A hook prints that line and ends with exit 0.
