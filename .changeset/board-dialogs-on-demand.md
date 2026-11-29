---
'mikoshi-construct': patch
---

Board UI v12. `board-data.js` and the section files no longer carry the drill-down dialogs. Each card, the handoff and the decisions get their own `board-dialog-<name>.js`, which sets `window.BOARD_DIALOGS[<name>]`. It is rewritten only when that dialog's mark (the hash of its content) moves, and removed when the card leaves the board. `board-data.js` and `board-stamp.js` carry only the marks. When you open a drill-down, the page injects that one script with a `<script>` tag and keeps it under its mark, so the board still works from `file://`, where Chrome blocks `fetch()` of sibling files. An open drill-down whose mark moves is read again. A projection after an upgrade removes the `board-section-dialog-*.js` files an older build wrote.
