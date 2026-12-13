---
"mikoshi-construct": patch
---

`scripts/cli/board-page.ts` is cut under 800 lines: its constants move to `scripts/cli/board-page/constants.ts`, the bus-down panel, handoff and snapshot reading to `bus-panel.ts`, and the card, handoff and decisions dialogs with the runs reading to `runs-html.ts`. The `lines:scripts/cli/board-page.ts` row leaves the ratchet. The board renders the same page.
