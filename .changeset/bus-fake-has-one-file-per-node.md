---
'mikoshi-construct': patch
---

Factory: the bus fake of the tests has one file per node under `scripts/tests/bus/fake/`, and `bus-fake.ts` only re-exports them. The cards of two nodes no longer change the same file.
