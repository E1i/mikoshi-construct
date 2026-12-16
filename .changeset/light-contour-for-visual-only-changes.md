---
"mikoshi-construct": minor
---

A repository can declare a `visual` adapter in `construct.json` or `.construct/attach.json`: its style paths, its markup paths and the patterns that mark logic in that markup. `construct intake` then adds a `visual:` line to a drafted card that stays inside those paths and has a geometry witness, and the factory's review of such a change reads the before and after screenshots and the diff. A logic pattern in a changed line, a path outside the adapter, missing or stale screenshots, or a witness that is not green gives the ordinary review. With no adapter declared nothing changes. Required CI and the merge stay the same.
