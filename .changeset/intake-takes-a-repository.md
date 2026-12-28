---
'mikoshi-construct': patch
---

Factory: the intake takes a repository instead of a database connection. `scripts/core/repositories/intake-repository.ts` holds the interface `IntakeRepository` and makes the repository with `intakeRepositoryOf(db, port)`; no file under `scripts/intake/` and none of the commands `intake-root.ts`, `import-root.ts` and `mutate.ts` imports `node:sqlite`, and each command makes the repository where it opens the bus. The flags and the output of the intake, its refusals, the numbers it gives, the events it writes with their dedupe keys, and what an import counts are the same.
