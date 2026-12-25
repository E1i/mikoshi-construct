---
'mikoshi-construct': patch
---

Factory: the owner's decisions take a repository instead of a database connection. `scripts/core/decision-tables.ts` holds the SQL of the table of decisions and the interface `DecisionRepository`, and `scripts/core/repositories/decision-repository.ts` makes the repository with `decisionRepositoryOf(db, port)`; the folds, the settler, the adder and the readers under `scripts/policy/decisions/` take the repository, and the composition makes it from the connection the reducer gives. The file of the decisions, their numbers, their terms, the events and what a replay builds are the same.
