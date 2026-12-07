---
'mikoshi-construct': patch
---

The supervisor roots `scripts/supervisor/{bg,start,supervisor,workers}.ts` no longer import `core/db` or `core/node`. `SWITCH_FLAG`, `LIVE_FLAG`, `INSTANCE_VARIABLE`, `GENERATION_VARIABLE` and `UNHANDED` move into the leaf `scripts/ports/bus-process-flags.ts`, which `core/node.ts` and `core/handover.ts` keep re-exporting with unchanged values. `scripts/supervisor/composition.ts` exports `SUPERVISOR_BUS`, the bus port value the supervisor and `start.ts` use. `recordSpawned` and `processBeatsOn` move to `recorded-worker.ts`. `startDetached` records a spawned worker only through an injected `record`, and `recordingStart()` wires it in for every production start, so the recorded identities are the same as before.
