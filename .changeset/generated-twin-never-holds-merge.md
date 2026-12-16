---
"mikoshi-construct": patch
---

A generated file no longer holds a merge. `scripts/core/generated-files.ts` now records, for each generated file, the generator that writes it and that generator's inputs. This covers `scripts/cli/board-page/ui-version.json` (a new `declarations/generated/` row) and the parts under `contract/factory/`. The merge node and the answer node no longer refuse such a file as outside the card's touches when one of its generator's inputs is in the touches, or when its text at the head is the same as on `main`. The answer node lists it as followed, not as a widening. The authority guard no longer reads the text of a generated file whose generator has inputs: it judges the source changes in the same diff. A file that no generator writes is refused as before.
