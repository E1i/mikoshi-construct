---
'mikoshi-construct': patch
---

Factory: the code that closes, reopens and reruns a pull request, and the code that records a verdict, is given a repository instead of a database connection. `scripts/core/repositories/pull-request-repository.ts` names the open pull requests that have a card, the ones of dropped cards, the admitted text of a card, the sessions that wrote it and what is already recorded for a head, and the review node and the window bind it where they hold the connection. `pr-close.ts`, `pr-reopen.ts`, `pr-rerun.ts` and `record-verdict.ts` import no `node:sqlite`, so the row `debt:db:scripts/nodes/review` of `contract/ratchet.json` falls from 11 to 7. Which pull requests are closed, reopened or rerun, the events, their dedupe keys and the order of the calls to GitHub are the same.
