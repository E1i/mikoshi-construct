---
'mikoshi-construct': patch
---

Factory: one scan of the contract generator has one memory. `findSites` and `filesSection` each make a `ScanMemory` and hand it down, so two scans in one process share nothing they read. The generated contract does not change.
