---
"mikoshi-construct": minor
---

What a shipped tool writes into your repository no longer shows up as untracked files or turns your lint red. The construct block of `.gitignore` now covers `.playwright-cli/`, `playwright-report/` and `test-results/`, and the shipped ESLint config of every preset ignores those folders together with `coverage/` and `.pnpm-store/`.
