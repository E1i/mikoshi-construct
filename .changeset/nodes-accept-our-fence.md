---
"mikoshi-construct": patch
---

A client with no write confinement of its own starts only inside the fence of the factory: launch, answer and review wrap it, and refuse it with `no_isolation` where the fence cannot stand, counting no failure. **Change of behaviour:** the answer node now reads the isolation of every client, Claude included, so a machine with no sandbox no longer answers; the task goes back to the queue. The fence opens localhost: whatever runs inside it can also reach any service running on this machine.
