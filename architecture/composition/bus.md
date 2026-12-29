# bus tick

The flow below is rendered from [bus.yaml](bus.yaml). Edit the model, then run
`pnpm composition:render`; `pnpm composition:check` fails when the diagram and the model drift apart.

<!-- composition:bus -->
`scripts/supervisor/run-root.ts` is the entry `pnpm bus:run` starts, and it hands its environment to `composeBusTick` in `scripts/supervisor/run.ts`, which composes the bus loop it keeps alive. Each tick NetWatch polls GitHub and writes what it observed; a poll that was skipped or refused ends the tick there. A ticked poll runs the rest in sequence on the one `bus.db`: the window requests, the reducer and the queues it derives. Before the queues, `sliceParentsOnce` runs the slice-parent backfill while the bus holds no `slice.parents.backfilled` event and a slice card without a parent, and never again once that event is written. Then, unless `pr-status.off` sits beside `bus.db`, `setStepStatuses` reads the step events after its cursor in `node_cursors`, which a first run opens at the last event of the journal, and posts the status check `mikoshi: <step>` only where the `prs` projection holds the pull request open on that head, at most `STATUS_BATCH` posts a tick, the rest in later ticks. Each post is recorded as `pr.status.set`, or `pr.status.refused` on a head GitHub refuses for good. A refusal for now records nothing: the root logs it, the tick goes on, and the next tick posts the step again. Last, the board projection is written. The status post is the only write to GitHub the tick makes. A NetWatch given a `ReleaseRuns` reader (the one `pnpm bus:netwatch` starts holds `GhCiRuns`) also reads the Release workflow run of the observed main sha and of the last main shas with no `release.run` yet, and writes one `release.run` per concluded run and conclusion, with its steps, verdict and failed step; a second tick writes nothing. It opens no wait: `releaseWaitsTick` in `scripts/supervisor/release-waits.ts`, wired by `orderAndShardTermTicks` in `scripts/supervisor/composition.ts` into the supervisor's order tick, opens one owner wait for each red `release.run`, deduped by its run id, and one owner wait for each red stretch of main. NetWatch reads the CI of the current main sha again until it is green or red and then writes one `main.settled` with the names of the failed tests; the wait names the first red sha after a green one and its pull request, and a second red sha in the same stretch opens none. The answer node reads the same event: a red pull request whose failed tests all fail on main too gets no answer round while main is red.

```mermaid
flowchart LR
  subgraph b_entry["Entry"]
    root["main → composeBusTick · the loop pnpm bus:run keeps alive"]
  end
  subgraph b_observe["Observe · GitHub read"]
    netwatch["NetWatch.poll → the observed events, main.settled and release.run · a skipped poll ends the tick"]
  end
  subgraph b_fold["Fold · bus.db"]
    releasewaits["releaseWaitsTick · one owner wait per red release.run and per red stretch of main · the supervisor's order tick"]
    requests["WindowRequestRunner.run · the window requests"]
    reduce["reduce → reducer.reduced"]
    sliceparents["sliceParentsOnce · slice.parents.backfilled, once"]
    queues["deriveQueues · superseded and queued tasks"]
  end
  subgraph b_report["Report · GitHub status and the board"]
    statuses["setStepStatuses → gh api POST statuses/<head> · mikoshi: <step> · open PR, current head, STATUS_BATCH a tick"]
    board["boardProjection · the board file"]
  end
  root --> netwatch
  netwatch -->|"ticked"| requests
  netwatch -.->|"a red release.run or a red main.settled"| releasewaits
  requests --> reduce
  reduce --> sliceparents
  sliceparents --> queues
  queues --> statuses
  statuses -->|"a refusal for now is logged and passed"| board
  queues -->|"pr-status.off"| board
```
<!-- /composition:bus -->
