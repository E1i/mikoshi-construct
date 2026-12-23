---
'mikoshi-construct': patch
---

Factory: the conformance cases of the bus fake have one file per node under `scripts/tests/bus/conformance/`, and the repositories of the nodes have a folder, `scripts/core/repositories/`, that the module `session` declares once. The cards of two nodes no longer change the same file. Behaviour does not change.
