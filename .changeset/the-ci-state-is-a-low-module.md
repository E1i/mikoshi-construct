---
'mikoshi-construct': patch
---

Factory: the CI state is a low module of its own, src/ci-state.ts, which imports nothing but node. The board and the ports read it from there, so the ports no longer import a command or a CI script for it. How a CI state is read does not change.
