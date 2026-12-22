---
"mikoshi-construct": patch
---

`construct board` now prints `held: <reason>` for a card the owner holds, as the board page and `pnpm board` already did. Before, the terminal board printed another blocker or `no blocker recorded` for that card. The line goes away once the hold is released, and a takeover by the window still prints no such line.
