---
'mikoshi-construct': patch
---

The launch node now has a composition model, `architecture/composition/launch.yaml`, rendered into `architecture/composition/launch.md`: the root that wires the starter as both starter and continuer, the `LaunchNode` that decides, the continuation decision that sends a session stopped at the context line or the spend limit back to a fresh session of the same card in the same tree, and the card's own pull request or its stop. Each card keeps its own tree, branch and pull request.
