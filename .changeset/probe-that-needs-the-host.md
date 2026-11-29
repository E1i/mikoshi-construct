---
'mikoshi-construct': patch
---

The `probe` skill that `init` writes for Claude Code gains a fourth boundary: a question whose answer is host state — processes, CPU, memory or network — is marked as needing the host before the probe is sliced, and is run by the window or another unsandboxed runner, never as a sandboxed card session.
