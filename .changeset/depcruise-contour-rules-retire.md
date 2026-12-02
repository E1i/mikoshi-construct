---
'mikoshi-construct': patch
---

`layers:check` no longer holds the directory contour rules: the ranked contours `policy`, `nodes`, `supervisor`, `window`, `intake` and `cli`, each `*-imports-nothing-to-its-right` rule, `ladder-imports-no-ranked-contour`, `no-factory-contour-imports-ladder` and `nodes-import-no-other-node` are gone from `.dependency-cruiser.mjs`, and with them all 127 rows of `.dependency-cruiser-known-violations.json`, which stays and is empty. The module-graph boundary check (`scripts/contract/module-graph/boundary.ts`) is the one guard of module boundaries. The rules that are not directory contours stay: `bus-core-imports-no-service`, `src-imports-no-script`, `core-imports-no-factory`, `takes-event-names-from-core`, `no-circular-bus-core` and `composition-module-only-from-its-listed-roots`.
