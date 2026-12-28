---
'mikoshi-construct': patch
---

Factory: the merge node finds the surviving mutations of a repository whose mutations run in the workflow `Mutations` and not in `CI`. It asks the run of `CI` first, and the run of `Mutations` when `CI` has no job `mutations`. In a repository whose `construct.json` or `.construct/attach.json` does not record `mutations` with `run` set to `ci`, it asks GitHub for no mutations at all.
