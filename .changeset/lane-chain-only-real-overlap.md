---
'mikoshi-construct': patch
---

The lane chain no longer serializes the factory. A card in an open release is chained only behind cards whose touches really intersect its own, or that it shares a depends edge with. Each of those cards must be live or planned in an open release, and a queued card in no release never binds a planned one. On every lay, `rechainByRelease` re-checks each entry of a waiting card's `after`. An entry that is ended, no longer intersects or no longer binds is dropped. A chain whose `after` empties sends the card to `chooseLane` again, which gives it the next free lane. When a launch slot is free and a planned card has no unmerged depends and no touch intersection with a live card, but it was laid on an earlier tick and has not started, `layLanes` raises a `board.alarm` with reason `idle_slot` naming the card. The alarm is raised once per card and admission.
