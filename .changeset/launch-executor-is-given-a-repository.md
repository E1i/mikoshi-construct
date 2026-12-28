---
'mikoshi-construct': patch
---

Internal: the executor and the worker of the launch node are given a repository instead of a database connection. `LaunchRepository` gets the questions of the worker and the writes of the executor, and `launch-root.ts` binds it once. The root also reads the environment and hands it to the executor and the card starter, so `launchEnv` has no default. In `contract/ratchet.json` `debt:db:scripts/nodes/launch` falls from 4 to 1 and `debt:env:scripts/nodes/launch` from 3 to 1. Which session starts, its environment, the handoff, the events and their dedupe keys are the same.
