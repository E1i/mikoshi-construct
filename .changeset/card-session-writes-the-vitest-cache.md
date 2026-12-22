---
"mikoshi-construct": patch
---

A card session can run vitest in a repository that keeps its cache in `node_modules/.vitest-cache`. The session sandbox denied writes to that directory once it existed, so the pre-push tests could not run. Installed packages, `.bin`, `.pnpm` and `.modules.yaml` stay closed to the session.
