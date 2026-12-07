---
'mikoshi-construct': patch
---

A pull request that changes only `scripts/ci/test-weights.json` now merges under the shard without the owner. GitHub gives no patch for a large weights diff, which used to keep the merge with the owner as a possible command outside the sandbox. The bus and the window now read the table at the head. They lift that veto only when the table is a JSON object of test paths to plain numbers. A string, an extra key, a nested value or any other file in the change still leaves the merge to the owner. Every other merge rule applies unchanged.
