---
'mikoshi-construct': patch
---

Internal: the error-text reading that prefers a command's stderr over its message has one home in `scripts/ports/prepare-tree.ts`; the close and review nodes call it instead of keeping their own copies. No command's behaviour or output changes.
