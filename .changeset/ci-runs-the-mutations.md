---
'mikoshi-construct': patch
---

The review role a construct writes no longer looks for mutations, and the factory's gate before a push no longer runs them: a CI job, `mutations`, runs them on the changed lines of a pull request, no merge waits for it, a surviving mutation is no finding of a review, and the bus records each survivor after the merge.
