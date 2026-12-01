---
'mikoshi-construct': patch
---

The board's overhead split now counts pipeline from the card's own bus events instead of taking it as whatever its sessions left over: the seconds of every `gate.run`, the `review_ms` of every review, the seconds of every answer round, the time CI stood pending on the card's pull request, and every owner wait from its opening to the closing of the same wait. Work is the time the card's sessions ran, minus the gates those sessions ran themselves. The main board shows only the cards whose pipeline is over twice their work and one line per card shape for the day; the per-card split appears only in the expanded board (`--all`). The role on a services tile of the board page now reads apart from the lore word next to it ("overhead ICE", not "overheadICE") and is never cut.
