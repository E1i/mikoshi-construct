---
'mikoshi-construct': patch
---

Factory: a mutation the CI run of a pull request had no time or no test to judge is now a record on the bus, in the state unchecked and with its reason. Until now the artifact carried only the number of them, so nobody came back to them. A later run turns the record into a survivor, a killed or a gone one, and the result of an older run never undoes a newer one. Unchecked records are read apart from the survivors and enter no pack of them. An artifact made before this change is still read.
