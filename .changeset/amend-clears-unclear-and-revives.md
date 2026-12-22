---
"mikoshi-construct": patch
---

`bus:request amend` now makes the last two edits of a written card that had no command. `--clear-unclear <field>` removes the answered `unclear:` line of that field and refuses a field with no such line. `--revive` puts a stopped, closed or dropped card back in the queue under its own number. It refuses a card whose work was merged, a card that has not ended, and a card whose stop still waits for the owner's answer.
