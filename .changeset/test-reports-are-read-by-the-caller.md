---
'mikoshi-construct': patch
---

Internal: the test reports and the coverage of the model are judged from data. `src/detect/repository-files.ts` is the one reader of a repository's files for them: the presence, the text and the time of a file, the list without `.git` and `node_modules`, the root with its real spelling, and the text of a regular file that lies inside the real root. `parseTestReport` takes the text of a report, or null when it cannot be read, and `src/model/junit-report.ts`, `src/model/vitest-report.ts` and `src/model/coverage.ts` import `node:fs` no more. Every verdict and every message is the same.
