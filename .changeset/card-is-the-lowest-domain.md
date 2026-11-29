---
'mikoshi-construct': patch
---

Card is the lowest domain module. `CardEvent` moves from `src/commands/intake/index.ts`, `UNCLEAR_PREFIX`, `WITNESSES_HEADING`, `parentsFromCardLines` and `SliceParent` from `src/commands/intake/slice.ts`, `runsOf`, `layerMasksOf`, `touchesWithoutRuns`, `RUNS_PREFIX` and `COVERING_REASON` from `src/card/covering-tests.ts`, and `SliceSources` from `src/card/slice-depends.ts`, all into `src/card/grammar.ts`. Every importer reads them from there, `src/commands/intake/admit.ts` no longer re-exports `ADMIT_SOURCE`, `pathsNamedOutside` or `parentsFromCardLines`, and the ratchet rows `card->intake`, `card->plan` and `card->quality` fall to none. The card contract names `src/card/grammar.ts` as the reader of the `Runs:`, `Witnesses:` and `unclear:` body lines, so `cardVersion` grows to 4 and every node still understands a card admitted at version 3.
