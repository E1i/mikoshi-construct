---
'mikoshi-construct': patch
---

`construct intake` sizes a card by a reading budget of its own: 55,000 tokens for XS, S, M and a card of unknown size, 265,000 for L. The budget was computed from `cardContextLineBySize` in `.claude/eddies.json`, so a repository that raised the context line of a session also let its cards grow. A session limit no longer changes how a card is sized or sliced, and the volume seam says the budget is the norm of the size. A repository that had set its own context lines now gets these fixed budgets.
