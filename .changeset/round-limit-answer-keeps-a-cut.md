---
"mikoshi-construct": patch
---

`owner:answer` on a wait past the review round limit reads the first word of the answer. `continue` or `answer` is recorded as continue-fixes on the current head, as before. `merge` binds `allow-merge` for the head and queues the merge task. `accept` does the same and also appends the owner's words to the card body. Any other answer, such as a cut, is bound to the card as the owner's words, with no continue-fixes label and no reopened review round.
