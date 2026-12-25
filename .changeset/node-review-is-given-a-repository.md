---
'mikoshi-construct': patch
---

Factory: the review node is given a repository instead of a database connection. `scripts/core/repositories/review-repository.ts` names what the node asks the bus for: the verdicts and rounds of a pull request, the paths widened on the latest admission, the green witnesses on a head, the unstarted tail cards, the divergence alarms, the decisions in force, the body of a card by its key, the sessions under live leases and the task operations. `review-root.ts` binds it for the node and is the only file of the node that reads the environment; the planner process, which may not import a node root, binds only its own reader. No file of `scripts/nodes/review` imports `node:sqlite`, so the rows `debt:db:scripts/nodes/review` and `debt:env:scripts/nodes/review` leave `contract/ratchet.json`. The depth chosen, the session started, the verdict, the round limit, the events and their dedupe keys are the same.
