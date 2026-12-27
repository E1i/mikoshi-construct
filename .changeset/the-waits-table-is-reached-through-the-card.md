---
'mikoshi-construct': patch
---

Factory: the bus core no longer reads or writes `owner_waits`. The two operations over it live in `card-wait-rows.ts` of the card, the names of `card_bodies` and `owner_waits` are declared once each, and a test keeps every table name to one declaration. Behaviour does not change.
