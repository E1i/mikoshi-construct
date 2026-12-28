---
'mikoshi-construct': patch
---

Factory: the watch of a window is given a repository instead of a database connection. `scripts/core/repositories/window-watch-repository.ts` reads the open pull requests, the holds of a card, the window's own card without a pull request, its last beat and the last activity of the cards in flight; `scripts/core/repositories/watch-cursor-repository.ts` holds the cursor file with its SQL and its lock. The roots of the watch, the warnings of the board and the start of a task bind them where they hold the connection. Five files of `scripts/window` import no `node:sqlite` any more, so the row `debt:db:scripts/window` of `contract/ratchet.json` falls by 5. What wakes a window, the exit codes, the cursor file and the printed lines are the same.
