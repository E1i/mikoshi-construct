---
'mikoshi-construct': patch
---

The board reads each card's overhead from its own bus events: work is the time its sessions ran (launch and continued sessions up to `card.session.ended`, plus the seconds of every answer step), total runs from its first session to `merge.done`, `card.closed` or `card.dropped` (or now), and pipeline is the rest — gates, push, CI, review, merge, repeat rounds and waits. A card in flight whose pipeline is over twice its work gets an amber board warning, and nothing more: no hold, no wait, no question. The services screen of the board page, in its HTML and its text form, shows each in-flight card's split and today's per-shape summary of the cards that finished. A card started again after it closed is measured from its latest start.
