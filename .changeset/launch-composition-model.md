---
'mikoshi-construct': patch
---

The launch node now has a composition model, `architecture/composition/launch.yaml`, rendered into `architecture/composition/launch.md`, drawn as the code runs it today. Every route starts at the `LaunchNode`: its start of a cheap or ladder card, and in `stopEnded` the continuations at the context line, after an overspend, after a body amend or a boundary handoff and after the usage-limit reset, the waits for the reset and for a ladder approval, the probe close, the card's own pull request and the stops. `continuation.ts`, `report-collect.ts` and `body-amend.ts` are evidence the node reads, not routers. A continued session reopens the same card in the same tree, and each card keeps its own tree, branch and pull request; the picker of #2645 and the resume into the next tree of #2526 change the model together with their code.
