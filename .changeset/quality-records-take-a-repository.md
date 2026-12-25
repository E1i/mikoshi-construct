---
'mikoshi-construct': patch
---

Internal: the records of the checks are given a repository instead of a database connection. `scripts/core/repositories/check-catalog-repository.ts` answers whether the check catalog is empty, its layers by test and by module, its recorded mutations and missing columns, the card of a branch, the size of a card and its gate runs, and writes the catalog and appends an event; no file of `scripts/ci` imports `node:sqlite`, and neither do `check-catalog.ts` and `check-matrix.ts`. `selectingNodes` takes the bound selections of the nodes. The tables and their columns, the tests a branch runs, the size gate, the recorded matrix and its key, and the output and exit codes of prepush are the same.
