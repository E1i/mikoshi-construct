---
"mikoshi-construct": patch
---

`intake --amend '#N' --priority <p>` with no other flag records the new priority and nothing else: the card's touches, card line, decision and notes stay as admitted, even when files outside the touches now import a touched file. The closure check and its corrections run only on an amend that edits the card itself, such as `--touches`.
