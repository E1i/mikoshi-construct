---
'mikoshi-construct': patch
---

Internal: the readers of the body of a card are given a repository instead of a database connection. `scripts/core/repositories/card-body-repository.ts` answers the current body of a card, the bodies of all cards, what the parked cards depend on, the witnesses recorded on a head and the backfill of the witness fields; `card-contract.ts`, `parking-reads.ts`, `witness-fields-backfill.ts` and `card.ts` import no `node:sqlite`, and neither does `plan-export.ts`. The backfill and the update node read an event through its parsed data, so both leave the list of hand-written event readers in `eslint.config.mjs`. Which admission is the current body, the fields of a card, the backfill event and the output of `pnpm card` are the same.
