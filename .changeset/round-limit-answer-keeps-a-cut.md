---
"mikoshi-construct": patch
---

`owner:answer` on a wait past the review round limit reads the first word of the answer. `continue` or `answer` is recorded as continue-fixes on the current head, as before. `merge` or `accept` binds `allow-merge` for the head with the owner's words and queues the merge task; the card body does not change. Any other answer, such as a cut, is bound to the card as the owner's words, with no continue-fixes label and no reopened review round.
