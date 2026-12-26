---
'mikoshi-construct': minor
---

`construct init` turns the mutations on in the CI of a new project: it records `mutations` in `construct.json` as `{ "run": "ci", "minutes": 15 }` and writes `.github/workflows/mutations.yml`, which runs `construct-mutations` on each pull request and at night. No merge waits for it. `--mutations off` leaves the workflow out, and `--mutation-minutes <n>` changes the time of a pull request. A repository whose `construct.json` has no `mutations` stays off until the flag is given, and `construct sync` offers the workflow only to a repository that records `ci`.
