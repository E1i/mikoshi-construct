---
'mikoshi-construct': patch
---

The live bus holds work in flight. Every ten minutes the supervisor moves the events of cards that ended (merged, closed or dropped) more than a day ago into `bus.archive.db` beside `bus.db`, together with their rows in `cards`, `card_bodies`, `card_releases`, `tasks` and `prs`, then reclaims the freed pages. A card with a queued or leased task, an open owner wait or an open pull request stays live. Owner waits, decisions and any event a live projection row still points at stay in the live bus. The live bus keeps one row per archived card in `archived_cards`, so a dependency on an archived merged card is still satisfied and one on an archived dropped card still reads as dropped. The legacy journal is not moved. The launch node's card lives are now a cursor fold: each tick reads only the events after its cursor instead of the whole log. `bus.snapshot.db` copies the smaller live bus.
