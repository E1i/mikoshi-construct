---
'mikoshi-construct': patch
---

Intake: a draft, an `--admit` and an `--amend` whose witness name filter selects no test are refused at write time, naming the witness, the file and the fix, and nothing is admitted. The filter is judged against the card's head when the card has one, and against the base otherwise, where a witness red on the base may still name a test not written yet. A test file the card creates is not read as missing. The witness run: a positive control or invariant on a test file the card creates, whose filter finds no test because the head does not carry that test yet, is logged as not run instead of refused, and the witness node records it unchecked, not green.
