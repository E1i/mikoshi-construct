---
'mikoshi-construct': patch
---

Internal: the JSON-object payload parse has one home in `scripts/core/stored.ts`; the bus status and launch readers call it instead of keeping their own copies, and the window watch keeps accepting array payloads through an explicit option. No command's behaviour or output changes.
