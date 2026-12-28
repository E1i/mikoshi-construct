---
'mikoshi-construct': patch
---

Factory: the merge node and the witness node read `process.env` only in their roots. `versionSmokeOnTheMachine` takes the environment as a required argument, and `WitnessExecutor` takes it as a part. The rows `debt:env:scripts/nodes/merge` and `debt:env:scripts/nodes/witness` leave `contract/ratchet.json`. The smoke, the recorded instance of a child and every event are the same.
