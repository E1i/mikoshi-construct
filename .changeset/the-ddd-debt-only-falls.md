---
'mikoshi-construct': patch
---

Factory: `contract/ratchet.json` now counts three kinds of debt, one row per directory: `debt:db:*`, files that import `node:sqlite` outside `scripts/core/`; `debt:spawn:*`, files that import `node:child_process` outside `scripts/ports/`; `debt:env:*`, files of the nodes, the supervisor and the window that read `process.env` outside a `*-root.ts`. The rows only fall, and a grown one is refused with the names of the new files. This change pays none of the debt.
