---
"mikoshi-construct": patch
---

The remaining factory seams outside the nodes and the supervisor now take the bus as an injected port and no longer import a bus-owned file. The entries behind `pnpm card`, `mutate`, `task:start`, `intake`, `bus:import`, `conveyor:measures`, `decisions:add` and `release:evidence` each start from a root under `scripts/cli/` that binds the bus, and the `construct-intake` bin starts from `dist/scripts/cli/intake-root.js`. Commands, flags, exit codes and output do not change.
