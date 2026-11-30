---
'mikoshi-construct': patch
---

An answer round checks its touches at the edit. The answer node reads the session's stream as it runs: when an Edit, MultiEdit, NotebookEdit or Write lands on a path inside the card tree, or a Bash command ends and a new path has appeared in the tree, that path is judged against the card's touches, creates and concept at that moment. A path outside them stops the session at once, before any gate runs on it, and the round ends as an outside-touches stop naming the path; a path that was already pending before the session does not stop it. Every answer round now records its gate decision in the bus as one gate-run event with the source `answer-round`: the gate it ran and its outcome, `undeclared` when the tree declares no gate command, or `skipped` with the reason (the session asked the owner, ended at the context warn, ended before every gate command ran, or ended without a gate decision, such as on an outside-touches stop).
