---
'mikoshi-construct': patch
---

Factory: the repository of the intake stands in the folder of the intake and belongs to its module. The core no longer holds a file that imports the intake for it. The two SQL reads of that file, the file of the bus and the states of the archived cards, stay in the core beside the other card reads.
