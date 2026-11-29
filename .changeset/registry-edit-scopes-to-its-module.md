---
'mikoshi-construct': patch
---

A change to `contract/module-files.json` or to a `declarations/modules/<module>.json` file no longer selects the reverse closure of the registry. The test selector reads the changed modules from the diff against the base the change is measured from (`HEAD^1` in CI, or `--base <rev>`; the gate's base in the session) and selects the tests that import a file of those modules, the generator's own tests and the tests every change runs. The CI selection, the window gate and the session gate's reach share it. When the base registry cannot be read, the old selection stands.
