---
'mikoshi-construct': patch
---

Factory: `session.heartbeat` names the role that ran: `role`, `role_version` and `instruction_sha`, or `instruction_unread` with the reason. A card session carries the stamp it was started with in `CONSTRUCT_ROLE_STAMP`, and an answer or a review session has one stamp, taken when it starts and written into its first record, every beat of the bus and, for an answer, every beat of its own hook, so a session that falls before it writes its own event is still known by the version of its role. A beat from an environment with no stamp, and every beat written before this change, carries none of the four keys.
