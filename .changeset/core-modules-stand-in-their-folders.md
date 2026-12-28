---
'mikoshi-construct': patch
---

The published `declarations/generated/event-payloads.json` names `scripts/core/events/events.ts` as the source of the event payloads. The file moved there from `scripts/core/events.ts`, when the modules of `scripts/core` got folders of their own. The payloads themselves are unchanged.
