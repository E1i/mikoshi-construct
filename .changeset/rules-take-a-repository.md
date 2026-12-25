---
'mikoshi-construct': patch
---

Factory: the rules of shards, rounds and witnesses take a repository instead of a database connection. `scripts/core/rule-reads.ts` holds the reads the rules take, and `scripts/core/repositories/rule-repository.ts` holds the interface `RuleRepository` and makes the repository with `ruleRepositoryOf(db, port)`; `policy.ts`, `shards.ts` and `round-limit-decision.ts` under `scripts/policy/` import no `node:sqlite`, and each caller makes the repository where it holds the connection. When a shard is active or spent, how many rounds a pull request has, who may continue past the limit and which witness denies a merge or a close are the same.
