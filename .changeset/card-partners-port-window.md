---
'mikoshi-construct': patch
---

The window, owner and cli importers of `scripts/core/card-hold.ts`, `scripts/core/inbox.ts` and `scripts/intake/parking-reads.ts` call their port-taking forms with a bus port bound at each family's root: `windowRequestBus()` binds the hold port of the window requests, `owner/inbox.ts` passes the card bus to `runInboxOn`, and the handoff check and handoff write read parked depends through a read-only bus port. `window/requests/reach.ts` no longer re-exports the db-taking card-hold forms. `gate:bus` as `gateNumbers` measures it (`scripts/contract/ratchet.ts`) is 666, equal to the value `contract/ratchet.json` records, so the row stays where it is.
