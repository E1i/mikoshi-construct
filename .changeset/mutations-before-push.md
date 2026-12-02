---
'mikoshi-construct': patch
---

The card session's pre-push gate now runs every catalog mutation on the files the change touches, not only those the card's witnesses were predicted to kill, and a survivor fails the gate so the session kills it with a test before the bus pushes. The mutations share the session gate's size budget: what is left after the planned tests is filled with witness-predicted mutations first, then the cheapest by the measured test weights, and the ones that do not fit are named as unchecked and left to review; the budget itself never grows. Review now reports a surviving mutation only when it escaped that run, and its tail card says so.
