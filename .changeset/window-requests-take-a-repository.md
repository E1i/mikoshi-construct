---
'mikoshi-construct': patch
---

Internal: the requests of a window are given a repository instead of a database connection. `scripts/core/repositories/window-request-repository.ts` answers what a request reads and writes, what the sweep of ended window sessions reads and what the tools of a request read; `window-requests.ts`, `window-request-tools.ts`, `window-door.ts`, `takeover-push-release.ts`, `window-session-end.ts` and `requests/context.ts` of `scripts/window` no longer import `node:sqlite`. The words, flags, refusals, events and dedupe keys of the request command are the same.
