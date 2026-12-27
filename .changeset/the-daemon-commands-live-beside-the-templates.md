---
'mikoshi-construct': patch
---

Internal: the module that reads the daemon commands from the shipped templates moves from `src/commands/attach/` to `src/materialize/`, beside the templates it reads, so the settings of a card session import no command. The commands a session is allowed, and what `init`, `attach`, `sync` and `doctor` write or print, stay as before.
