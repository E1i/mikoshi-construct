---
'mikoshi-construct': patch
---

window: `miko:exit` reads the loop window's roll line as the window's start context plus `windowContextLine` as working room, not as an absolute context: a window that started at 60k context is not at its line at 150k and is at 160k. The start is the first measured context of the session's transcript. A card session keeps its card line. The Eddies hook still warns the window at an absolute `windowContextLine`, and `miko:exit` takes that warning as a context stop, so the window rolls at 100k until the hook reads the same line. `scripts/window/start-context.ts` names what a window loads before its first action (CLAUDE.md with its imports, the unscoped rules, the window-core hook output, the handoff) and its estimated tokens, and a test holds that set at or under 30k.
