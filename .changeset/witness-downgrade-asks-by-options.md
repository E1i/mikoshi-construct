---
'mikoshi-construct': minor
---

When a new body of an admitted card weakens a witness, intake asks the owner one question for each weakened witness, with the old and the new witness in it and two options: allow the weaker one, or keep the old one. Each question is a wait of its own, `W<event>` when one witness is asked and `W<event>.<n>` when several are, and the answer is the number of an option. Consent is no longer read from the words of an answer: a comment beside the option changes nothing. A wait opened before this change carries no question, so its answer allows nothing, and the next `construct intake --admit` or `--amend` asks again with options.
