---
'mikoshi-construct': patch
---

Internal: the readings that find a question to answer are given a repository instead of a database connection. `AnswerRepository` in `scripts/core/repositories/answer-repository.ts` names what the candidates, the source of an answer and its duties ask of the bus, and it owns the one SQL statement `answer-candidates.ts` ran itself; the composition, the node and the other callers bind it where they hold the connection. None of the three files imports `node:sqlite`, so `debt:db:scripts/nodes/answer` in `contract/ratchet.json` falls from 9 to 6. The candidates and their order, the waits, the events and the dedupe keys are the same.
