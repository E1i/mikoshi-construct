---
'mikoshi-construct': patch
---

Factory: a card whose session has a recorded end stops counting as live at once. Until now its last heartbeat kept it live for 20 more minutes, so a pull request that waits for the owner went on holding the start of the cards that overlap it. A session that went silent with no recorded end still counts as live for the full 20 minutes, and the end of one session does not put out another session of the same card.
