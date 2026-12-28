---
'mikoshi-construct': patch
---

Factory: a night run in GitHub Actions on main finishes the mutations a pull request had no time or no test to judge. It takes them from the artifacts of the merged pull requests, finds each one on main by the text of its lines, and writes killed, survived, gone or still unchecked. What does not fit goes to the next night with its reason and runs before the new ones. Until now nobody came back to them. Run by hand with a range of pull requests, it generates the mutations of their merge commits again. No merge waits for it.
