---
"mikoshi-construct": patch
---

The window request handlers take the bus as a port: the files of `scripts/window/requests/` and `window-request-tools.ts` import no bus-owned file and receive their reads and writes from `windowRequestBus()`, and the entries `window-requests.ts` and `owner-command.ts` take the real bus from the composition root. A request runner composed without the port refuses every read and write by name, not only the holds.
