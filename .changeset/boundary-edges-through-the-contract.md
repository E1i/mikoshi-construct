---
'mikoshi-construct': patch
---

The module graph has no boundary violation left. Board, release and window imported node and session files that sat outside those modules' contracts. The contracts now name those files: the session's expected-time, launch's candidates and lane assignment, the review and update executors, restart's role and role readings, close's task-close and task-merged, and the answer executor. No `may_use` or layer changed. The ten `boundary:*` rows are gone from `contract/ratchet.json`. One witness now checks that the tree has no boundary violation and the ratchet holds no boundary row, and it includes the law that card imports nothing from intake, plan or quality.
