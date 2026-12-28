---
'mikoshi-construct': patch
---

Factory: a board build that takes long no longer wakes the window as a stale board. The board timer now also records when a build starts, and the watch stays silent while that build has run for 2 minutes at most. Past that it wakes and says when the build began and for how long it has not ended. A build that fails again and again keeps the time of the first start, so it still wakes the window. A timer that goes silent between builds wakes it after 3 ticks, as before.
