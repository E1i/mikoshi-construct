---
'mikoshi-construct': patch
---

Idle bus nodes stop polling. `bus-events.stamp` used to move with every event, including each node's own minute heartbeat, lease renewals, NetWatch ticks and the reducer's own `reducer.reduced`. So every idle node saw a new mark on each 5 s check and read the bus again. The reducer now moves the stamp only when an event other than a service event has arrived. Service events are the same list the board ignores, which now lives once in `scripts/core/every.ts`. An idle node with only heartbeats on the bus runs no statement between its minute ticks. The board's dead `whole.moved` guard is removed: every full build follows a new event or a passing minute, and both move a slot.
