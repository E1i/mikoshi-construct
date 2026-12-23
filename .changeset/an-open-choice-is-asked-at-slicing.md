---
'mikoshi-construct': patch
---

Intake: a card with an unsettled choice is no longer admitted. A draft now carries `choices`, each with its question, options, answer and who gave it; the field is required, and an empty list needs `choicesChecked`, a sentence saying what was checked. A choice with no answer or an unclear field holds the whole draft with exit `3`, and a bus-wired run opens one owner wait that lists every open choice; a first `--admit` of a card with an unclear field is held the same way. A card of size `L` is refused without `whole`, the reason it cannot be cut. Intake cannot prove that a declared empty list is true.
