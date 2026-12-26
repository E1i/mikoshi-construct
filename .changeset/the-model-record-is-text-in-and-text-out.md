---
'mikoshi-construct': patch
---

Internal: the model gives and takes the text of `construct.model.json`, and the disk is the caller's. `readModel` takes a `RepositoryFiles` in place of the root, `writeModel` is now `modelRecordText`, which returns the checked text and writes nothing, and `src/model/write.ts` imports `node:fs` no more; `init` and the Engram write the text themselves. The bytes of the record and the refusal of a record from a later build are the same. A record that is there and cannot be read is still refused, now in words that name the file.
