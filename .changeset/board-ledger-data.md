---
'mikoshi-construct': patch
---

The board's overhead reading carries a `ledger` for today's closed cards: per card its time by part, plan (`planMs`, the size norm) against fact (`factMs`), and its sessions by role; and the day's spend split by `launch`, `answer`, `review` and `window`. A session with no model or spend reads `UNREAD`, never 0. "Today" is the owner's UTC+7 day, for the ledger and for the daily overhead summary alike. The ledger and the day's summary are rebuilt only when a new card end lands on the bus; heartbeats are folded from a watermark, so a board build reads only the heartbeats it has not seen yet. Reading a card's overhead takes fewer bus queries, and no longer scans every owner-wait close since the card started.
