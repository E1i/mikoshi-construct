---
"mikoshi-construct": patch
---

Lanes live only in the bus. `construct intake --move #N --to lane-<n>` now writes `card.moved` with `{ lane }` alone and touches no file. Nothing lists, creates, renames into or deletes a `parking/lane-*` folder any more: the journal import admits no card from one, and close leaves one alone. The lane assigner keeps a moved card in its lane across reflow and rechain until the card is admitted or deferred again, so it launches from its new lane on the next tick. A lane is never headed by a held card, or by a card of a later release while a card of an earlier release queues in it.
