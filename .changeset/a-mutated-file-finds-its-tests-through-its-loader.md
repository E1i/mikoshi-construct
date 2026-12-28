---
'mikoshi-construct': patch
---

Factory: a mutated file that no test imports directly is now judged by the tests of the nearest module that loads it, found one step of imports at a time. Until now its mutations were left unchecked with the reason that no test loads the file. A file with direct tests keeps exactly those, and a file no test reaches keeps the reason. A run now takes the conditions and the calls first, then the numbers and the booleans, then the regular expressions.
