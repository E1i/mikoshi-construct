---
"mikoshi-construct": patch
---

The touch-scope policy reads the placement graph — the modules, composition roots, composition imports and exclusions of the module section — from the concept files under `contract/factory/`, one file or bucket per concept, through `placementGraphOfConcepts`. It reads the same graph `placementGraphOf` reads from `contract/factory.json`, and a missing or unreadable section still reads as no graph.
