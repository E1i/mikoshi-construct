---
'mikoshi-construct': patch
---

Four modules no longer keep state for as long as the process lives: the git port, the module declarations, the scratch run root and the package manager detection. The version of pnpm is read again on each detection instead of being remembered.
