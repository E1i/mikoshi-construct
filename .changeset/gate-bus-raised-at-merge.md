---
'mikoshi-construct': patch
---

Merge: the bus raises gate:bus itself when it merges a pull request, by one per new bus-reaching test file measured on the merge commit, and CI excuses exactly that count, so pull requests no longer carry the gate:bus raise and no longer wait for each other on that row; any other ratchet growth stays the owner's.
