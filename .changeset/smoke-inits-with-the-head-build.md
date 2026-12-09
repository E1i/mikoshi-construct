---
"mikoshi-construct": patch
---

The consumer smoke on a version pull request materializes the consumer with the build of the checkout it certifies: the version smoke passes `--construct <checkout>/dist/cli.js`, the smoke runs that file under its own node and defaults to the `dist/cli.js` of its checkout, refusing one that is not built, and never runs a `construct` found on `PATH`. A launch session now allows `codex exec` from its role, whatever its card, so a launch with no card grant, as in a smoke tree, runs the second client under `dontAsk`; the rule widens the allow list only, not the sandbox.
