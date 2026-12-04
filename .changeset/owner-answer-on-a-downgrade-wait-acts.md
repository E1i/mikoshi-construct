---
'mikoshi-construct': patch
---

The owner's answer to a witness-downgrade wait now acts. An answer counts as allowing an asked downgrade when it is a plain consent ("да", "go ahead") or when it names both the card and the witness id. The bus then records the allowances the wait asked, and `intake --admit` takes the amend without the literal allowance phrase. Any other answer is recorded as keeping the downgrade, and the outcome line says how the answer was read. While that decision is in force, intake does not open the same question under a new wait id. An answer to a downgrade wait is always the downgrade answer, even when its first word is a node word. Closing a downgrade wait no longer raises a dead-end alarm, and an answer to another wait of the card is never read as a downgrade answer.
