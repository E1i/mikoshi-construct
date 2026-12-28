---
'mikoshi-construct': patch
---

Internal: the two files that read the command of a witness live in the card module, and the ports that use them import no command. A witness command is read as before.
