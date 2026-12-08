---
'mikoshi-construct': patch
---

window: the loop window's roll line is the window's start context plus `windowContextLine` as working room, not an absolute context: a window that started at 60k context is not at its line at 150k and is at 160k. The start is the first measured context of the session's transcript. The Eddies hook and `miko:exit` read the same line, and a card session keeps its card line. `scripts/window/window-start-set.ts` names what a window loads before its first action (CLAUDE.md with its imports, the unscoped rules, the window-core hook output, the handoff) and its estimated tokens, and a test holds that set at or under 30k. The window's start reads only the handoff: `architecture/window-core.md` no longer makes `pnpm board --json --live` the start reading, and the board is read on demand.
