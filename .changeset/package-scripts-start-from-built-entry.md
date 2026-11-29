---
'mikoshi-construct': patch
---

Package scripts start through one launcher, `node --disable-warning=ExperimentalWarning scripts/core/built-entry.ts <script>.ts`, which node runs by its own type stripping. On a checkout whose `dist/built-from` names its `HEAD` the launcher runs the script's `dist` twin in the same process, with no `--import tsx`; anywhere else it loads tsx and runs the source, so a card tree keeps tsx's transform cache. The scripts the bus resolves by their command text (`bus:run`, `bus:bg`, the node workers, `task:start`) and `test`, `test:watch`, `composition:check` and `composition:render` keep the `node --import tsx` form. Factory modules find the repository root through one resolver, `repositoryRoot` in `scripts/core/built-entry.ts`: a module run from its `dist` twin in a built checkout gets the checkout, and the installed package keeps its `dist`-relative root.
