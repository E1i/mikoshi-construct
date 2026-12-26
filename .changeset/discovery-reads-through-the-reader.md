---
'mikoshi-construct': patch
---

Internal: discovery reads the repository through `RepositoryFiles` and writes nothing. `discoverMechanics` takes the reader and the git readings in place of the root, `readEngram` takes the readers of the Engram folder and of the root, and `engramFiles` returns the files of the Engram, each with its path and its checked text; `src/atlas/index.ts` makes the folders and writes them. The place and the bytes of the Engram and of `.construct/mechanics.json` are the same. A mechanics file that is there and cannot be read is still refused, now in words that name the file.
