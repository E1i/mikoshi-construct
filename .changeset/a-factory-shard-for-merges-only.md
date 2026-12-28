---
'mikoshi-construct': minor
---

cli: `construct-factory --mode ghost-protocol --scope merge` issues a shard for merges only. It needs the owner word `ghost-protocol <n>h merge`, and neither word opens the other's shard. Without `--scope` the shard stays `merge+decisions`, as before.
