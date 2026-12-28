---
"mikoshi-construct": minor
---

cli: a pull request past its review rounds asks the owner by options: accept it, one more round of fixes, cut the rest into a new card where the findings allow a cut, or close it. The question names the pull request and its head, and recommends an option by what the review found. `owner:answer Q<N> <option> [comment]` writes the same `allow-merge` or `continue-fixes` decision as before, for that head only: when the head has moved, the answer is refused, the new head is named and no decision is written. A cut that was lost or needs a decision asks by options too. The first word of an answer no longer decides past the round limit: words on an older wait with no question are refused with the two `pnpm decisions:add` commands to run instead, and words said to a card with no open wait are kept as a decision and open nothing.
