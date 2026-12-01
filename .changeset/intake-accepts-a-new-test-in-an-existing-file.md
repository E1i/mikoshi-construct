---
'mikoshi-construct': patch
---

Intake now admits a witness that adds a new test to a test file the base already holds: when the witness is red on the base, a `-t` that selects no test in the base copy of the file is the lawful red, not a dead filter. A `-t` that is a file path, an invariant witness whose `-t` selects nothing on the base, and a test file neither on the base nor in the card's creates are still refused.
