---
'mikoshi-construct': patch
---

Factory: the rule that reads the question of a session opens no file. `scripts/policy/session-question.ts` imports no `node:fs`: `readSessionQuestion` takes the real spelling of a path and the text of a file of the card tree as two functions, and `scripts/ports/worktree.ts` holds both as `realSpelling` and `treeText`. The answer node and the launch node pass them. Which question is refused, with which words, and how a path written through a link is spelled are the same.
