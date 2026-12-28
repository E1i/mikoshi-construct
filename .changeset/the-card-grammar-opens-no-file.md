---
'mikoshi-construct': patch
---

The grammar of a card checks a `layer:<id>` entry of `runs` against a list of layer names generated into `scripts/core/factory-paths.ts`, and no longer finds and reads `scripts/core/layer-map.json`. One run of `pnpm declarations:update` writes both files from one assembled map. An unknown layer is refused with the same words; the refusal for a build with no layer map is gone, because such a build cannot be made.
