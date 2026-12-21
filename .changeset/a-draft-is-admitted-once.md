---
"mikoshi-construct": patch
---

`intake --draft` no longer gives a second number to a card the bus already holds. A draft card with the same name and the same task text as an admitted card, whatever its state and also after the bus archived it, refuses the whole draft. The refusal names the admitted card, its state and the command that edits it (`pnpm bus:request amend --card N`). A shared name alone is not a match.
