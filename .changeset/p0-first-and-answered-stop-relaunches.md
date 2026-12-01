---
'mikoshi-construct': patch
---

The launch queue takes a p0 card before any other task. A queued p0 is leased before older launch tasks, comes first among the launch candidates, and no lane hold keeps it back. It starts on the first free slot. When the owner answers the wait of a card that stopped with no open pull request, the next supervisor tick admits the card again, and it launches on its existing tree without `owner.launch`. Such a card no longer raises a dead end. A stop on an open pull request keeps the answer route.
