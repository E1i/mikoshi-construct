---
'mikoshi-construct': patch
---

Internal: the `ladder` module takes the step-accounting files of `src/commands/cost/` (`bus`, `cheap`, `claude-code`, `expect`, `ledger`, `sample`, `source`, `step-cache`, `steps`, `turns`, `usage`) and `src/commands/run-record.ts` from `cost` and `release`. `stepsOfRepository` (with `knownSteps`) has one home, `src/commands/cost/expect.ts`, which the cost barrel re-exports; `scripts/ladder/expect-sample.ts` imports it from there, and `scripts/ladder/expect.ts` reads `scripts/ladder/expect-sample.ts` instead of the cost barrel. `withReadOnlyBus`, `claudeProjectsDir` and `projectKey` stay in `src/commands/cost/bus.ts` and `claude-code.ts`, now ladder files, because the product boundary (`tests/delivery-boundary.test.ts`) keeps bus code out of `dist/cli.js`. The ratchet rows `boundary:ladder->cost`, `ladder->release`, `node-close->cost`, `release->cost` and `session->cost` are removed. Behaviour is unchanged.
