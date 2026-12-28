---
'mikoshi-construct': patch
---

Factory: a node heartbeat now means that the node completes its passes. Each beat carries the time of the last completed pass, and a pass of the launch node includes the stops the owner asked for. When a node keeps beating but has completed no pass for longer than one minute, the supervisor raises one alarm and restarts it. One long pass is not judged, and a beat without the new field is judged by its age alone, as before.
