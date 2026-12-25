---
'mikoshi-construct': patch
---

Factory: each agent of `.claude/agents` has a versioned contract, `SUBAGENT_CONTRACTS` in `scripts/policy/role-contract.ts`, apart from the roles of the client, and `contract/contours/role.schema.json` accepts its rights (`role/1.1`). `window.subagent` names that contract: a start and an end carry `role_version`, and a start also carries `instruction_sha`, the hash of the agent file when the start is recorded, or `instruction_unread` with the reason when the file could not be read. A subagent with no contract is recorded by its name only.
