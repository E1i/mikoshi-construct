---
'mikoshi-construct': minor
---

Factory: a question and its answer have one versioned contract. `scripts/core/question.ts` parses both records and names every reason it refuses one, and `contract/contours/question.schema.json` and `contract/contours/answer.schema.json` state the same shapes for a reader outside TypeScript. The kind of a question says whether the owner or the window decides it, and the answer is the number of an option: a comment never changes what was chosen. No node, command or board reads the contract yet.
