---
'mikoshi-construct': patch
---

The policy decisions readers no longer import `card-readings`. Card states come from the `CardReads` contract. Wait ids come through `DecisionEventReads.waitIdsAmong`, which `DECISION_EVENT_READS` wires in at the composition root.
