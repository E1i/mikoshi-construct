---
'mikoshi-construct': minor
---

Factory: the gate before a push runs `pnpm contract:bump` after lint and before the tests, so a contract change without its changeset or its section version is red in the session and not first in CI. A red prints what the command said. When the tree reaches no release tag, or the tag carries no surface record this build can read, the step prints `contract:bump unchecked: <why>, CI judges` and the gate goes on: `contract:bump --recorded-base` exits 3 there. The CI job stays as it was.
