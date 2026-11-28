---
'mikoshi-construct': patch
---

An idle bus costs no CPU. The reducer thread reads only the event head while nothing new arrives, and when the head moves it writes `bus-events.stamp` beside `bus.db`. An idle node reads that stamp each turn and leaves the bus alone until the stamp moves or its minute tick is due. Without a stamp it reads the bus on every turn, as before. Service events (`session.heartbeat`, `card.pulse`, `window.heartbeat`, `process.heartbeat`, `netwatch.tick`, `netwatch.skipped`, `reducer.reduced`, `node.detected`, `node.equivalence`, `task.renewed`) never cause a board projection. The board is projected only while someone views it: a page that reads `board-stamp.js` or a fresh `board-viewer` marker counts as a viewer. With no viewer, a change the board shows is built in the background at most once a minute. `board-data.js` is rewritten only when a section hash, a filter or an alarm changes.
