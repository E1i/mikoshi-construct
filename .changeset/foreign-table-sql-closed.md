---
'mikoshi-construct': patch
---

The no-foreign-table-sql rule is closed: it is an unconditional error on every source file under `scripts/` and `src/`, and `scripts/quality/foreign-table-sql-excepted.json` is gone. The one exception left is named in the rule with its reason, `JOURNAL_HISTORY_REPLAYS` in `eslint.config.mjs`: `scripts/core/report.ts`, which replays the journal history into an in-memory copy of the bus and never writes the bus file. `construct card <N> --chain` and the card dialog on the board read the chain through the operations of its owners: the admitted body from `card-bodies.ts`, the events from `events-query.ts`, and the card's pull requests from `pr-readings.ts`, which the callers now pass to `cardChain`. The intake line that keeps an XS card whole is reworded so the rule no longer reads it as SQL. What the chain and the board show does not change.
