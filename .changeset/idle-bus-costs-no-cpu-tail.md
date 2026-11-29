---
'mikoshi-construct': patch
---

Idle bus nodes stop polling: the events stamp moves only past reduced events that are not service events, and the board page fetches only changed sections instead of the whole board data.
