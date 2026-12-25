---
'mikoshi-construct': patch
---

Factory: `card.started`, `card.continued`, `card.answered` and `review.recorded` name the role that ran: `role`, `role_version` and `instruction_sha`, the hash of the files its instruction is built from. When a file of the instruction cannot be read, the event carries `instruction_unread` with the reason in place of the hash, and the session starts all the same. Events written before this change carry none of the four keys, and a reader takes them as unknown.
