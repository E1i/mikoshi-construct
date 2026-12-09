---
"mikoshi-construct": patch
---

The consumer smoke on a version pull request materializes the consumer with the build of the checkout it certifies: the version smoke passes `--construct <checkout>/dist/cli.js`, the smoke runs that file under its own node and defaults to the `dist/cli.js` of its checkout, refusing one that is not built, and never runs a `construct` found on `PATH`. A launch session now allows, from its role and whatever its card, the one form the smoke claims, `codex exec --json -s read-only -C <its tree> *`, so a launch with no card grant, as in a smoke tree, runs the second client under `dontAsk`. `codex exec` is excluded from the sandbox, so this lets every launch session run that command outside the Claude sandbox without a prompt, confined by Codex's own read-only sandbox; a wider sandbox flag or another tree is not allowed.
