---
"mikoshi-construct": patch
---

The consumer smoke on a version pull request materializes the consumer with the build of the checkout it certifies: the version smoke passes `--construct <checkout>/dist/cli.js`, the smoke runs that file under its own node and defaults to the `dist/cli.js` of its checkout, refusing one that is not built, and never runs a `construct` found on `PATH`. A launch session now allows, from its role and whatever its card, the one exact call the smoke claims, `codex exec --json -s read-only -C <its tree> 'Reply with the single word ok.'`, with no wildcard, so a launch with no card grant, as in a smoke tree, runs the second client under `dontAsk`. `codex exec` is excluded from the sandbox, so every launch session can run that one call outside the Claude sandbox without a prompt, confined by Codex's own read-only sandbox; any other flag, before or after the tree, another tree or another prompt is not allowed.
