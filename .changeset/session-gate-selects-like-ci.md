---
'mikoshi-construct': patch
---

The session gate (`prepush`) selects tests as CI does: it takes the closure `selectRun` computes for the changed files — the tests that reach a changed file through its callers, not only its direct importers — and adds the card's runs and witnesses to it. Its summary line names the layers the change reaches instead of the narrow selection and its reach, and the gate run it records in `gate.run` carries `LAYERS_WHY` (“the layers the change reaches”) instead of `NARROW_WHY`.
