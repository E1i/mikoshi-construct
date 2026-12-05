---
'mikoshi-construct': patch
---

The fast lane now merges: the bus composition wires the fast-lane reading into its candidate rules, so a window edit whose diff reads low risk is no longer a review candidate and the merge executor merges it on green CI with no review pass, publishing the review status as the fast lane. A review that asked for changes, a diff that reaches R1, R2, the bus core, a contract or a registry, or more than ten files keeps the ordinary path.
