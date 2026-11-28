---
'mikoshi-construct': patch
---

Idle bus nodes stop polling. `bus-events.stamp` used to move with every event, including each node's own minute heartbeat, lease renewals, NetWatch ticks and the reducer's own `reducer.reduced`. So every idle node saw a new mark on each 5 s check and read the bus again. The reducer now moves the stamp only when an event other than a service event has arrived. Service events are the same list the board ignores, which now lives once in `scripts/core/every.ts`. An idle node with only heartbeats on the bus runs no statement between its minute ticks. The reducer moves the stamp only past events it has reduced, so a node never wakes before the work is in its queue.

The board's `board-data.js` no longer carries the slot HTML. On first paint the page fetches every section from its own file, and after that only the sections whose hash moved. A full build rewrites `board-data.js` only when the set of sections, the dialog marks, the filters or the alarms move, so a full build with nothing shown moved leaves it alone.
