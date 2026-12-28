---
'mikoshi-construct': patch
---

Factory: a rebuild of the bus projections no longer brings ended cards back. The archive now says which cards have ended, so an archived card does not return to the queue, a decision on it does not return to force, and a wait closed before the card was archived, or before the card of its pull request was dropped, does not open again. A bus that an earlier rebuild damaged repairs itself: the first start of this version rebuilds the projections once, later starts do not, and no command is run by hand.
