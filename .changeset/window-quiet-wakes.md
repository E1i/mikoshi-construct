---
'mikoshi-construct': patch
---

window: with `quiet` on in the machine-wide `limit.json`, `miko:watch` wakes the window only on an owner wait, a board alarm, or a merge or a stop of a card the window holds (started by it or taken over); a review, a pull request observed or closed, and the events of other cards no longer wake it. A factory-down or stale-board signal still wakes it. With `quiet` off nothing changes. Every wake is written to the bus as a `window.woken` event, so wakes per bus move can be counted from a copy of the bus.
