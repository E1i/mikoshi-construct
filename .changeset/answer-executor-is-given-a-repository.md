---
'mikoshi-construct': patch
---

Factory: the executor of the answer node, its worker and its duties are given a repository instead of a database connection. `AnswerRounds` in `scripts/core/repositories/answer-repository.ts` names the reads and writes of an answer round, among them one method that commits what a duty writes together with the end of its task; `answer-root.ts` binds it once and is the only file of the node that reads the environment. `scripts/ports/card-tree.ts` takes the reading of the recorded tree as a bound function. The rows `debt:db:scripts/nodes/answer` and `debt:env:scripts/nodes/answer` leave `contract/ratchet.json`, and `debt:db:scripts/ports` falls to 2. The sessions, their environment and prompts, the published answers, the waits, the events and their dedupe keys are the same.
