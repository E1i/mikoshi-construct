---
"mikoshi-construct": minor
---

A generated project's window runs the second client only through `node scripts/construct/codex-read-only.mjs <tree> <prompt>`, a new template script that spawns `codex exec --json -s read-only -C <tree> -- <prompt>` with no shell and refuses any other arguments. The project's `.claude/settings.json` allows that one command, runs it outside the sandbox, asks before an edit of the script and denies the sandbox a write to it; no allow rule names a direct `codex exec` call.
