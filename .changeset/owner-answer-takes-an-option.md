---
"mikoshi-construct": minor
---

`owner:answer Q<N> <option> [comment]` answers a wait that asks a question by the number of an option. An option may name an action (merge, review, answer, launch, widen, allow-downgrade, keep-open, window-takes), and the bus makes that move; a chosen `widen` adds every path of the question, files of the repository root included. Words in place of the number, or a number that is not there, are refused with the question and its options. The comment is kept with the answer and in the decision, and no code reads it. A session cannot offer `merge` or `allow-downgrade`. A wait with no question still takes words, and its widen now also takes a path of the card's stop that stands word for word in the answer.
