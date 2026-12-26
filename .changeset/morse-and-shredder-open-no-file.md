---
'mikoshi-construct': patch
---

Factory: the journal of the MORSE predictions reaches the disk through the port `scripts/ports/prediction-journal.ts`, which gives the real path of a folder and appends one line. The line of a prediction and the refusal of a journal inside a repository, also through a link, stay the same. `readTaskFiles`, `readWindowRows` and `readPolicyRows`, which nobody called, leave `scripts/policy/shredder/reader.ts`, so neither file opens the disk any more.
