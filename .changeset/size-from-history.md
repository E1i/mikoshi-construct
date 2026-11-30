---
"mikoshi-construct": patch
---

A card is sized from history. The close node now records a closed card's total time (from its first start to its close) in the calibration record, and sizes its cost from that time and its review rounds. Intake reads those calibration records off the bus. When at least three closed cards carry a cost size, the card body gets a `history:` line if their size differs from the declared one. That line gives the median size of the closest past cards by reading, plus their median time and rounds. It is refined with every new record. The card format moves to version 5 for this line.
