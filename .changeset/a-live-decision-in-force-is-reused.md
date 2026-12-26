---
'mikoshi-construct': patch
---

Factory: `construct-factory --mode ghost-protocol` reuses an allow-live decision that is already in force. It no longer tries to write a second one and prints no refusal; one line names the decisions it reuses, such as `allow-live already in force: D-1, D-3`. A queue with no decision in force still gets one that ends with the shard.
