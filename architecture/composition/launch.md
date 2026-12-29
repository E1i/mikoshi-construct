# launch node

The flow below is rendered from [launch.yaml](launch.yaml). Edit the model, then run
`pnpm composition:render`; `pnpm composition:check` fails when the diagram and the model drift apart.

<!-- composition:launch -->
`main` in `scripts/nodes/launch/launch-root.ts` is the composition root of the launch node. It builds the client adapter of the bus, the `ShiftCardStarter` of `scripts/nodes/launch/launch-starter.ts` over the starter ports and the `LadderCardStarter` of `scripts/ladder/ladder-starter.ts` beside it, wires the readers of what a session leaves, and hands them all to `runLaunchWorker`, which runs the `LaunchNode` of `scripts/nodes/launch/launch-worker.ts` on the one `bus.db`. The `ShiftCardStarter` is wired twice: as the starter of a cheap card and as the continuer. The `LaunchNode` is the decision point, and every route of the flow starts at it. It leases the launch task of a queued card and starts it with the starter of its contour: a cheap card with no held tree gets a fresh tree and branch cut by `task:start`, a card whose candidate carries `continueIn` is relaunched in the tree it already holds. Between ticks `stopOverdue` of `scripts/nodes/launch/running-sessions.ts` watches every running session, and once a session's process is gone `stopEnded` of `scripts/nodes/launch/ended-session.ts` decides. It reads what the session left through readers that route nothing: `scripts/nodes/launch/continuation.ts` (`reachedContextLine` and `stoppedOnSpend` on the Eddies journal of the session, `reportedQuestions` and `reportedStopReason` on its report, `builtHandoff` for the handoff the bus writes when the session wrote none, and the `MAX_RESTARTS` limit), `scripts/nodes/launch/report-collect.ts` (a missing report, the reset of the usage limit the client port measured) and `scripts/nodes/launch/body-amend.ts` (a card body amended since the start). The usage limit and the last steps for the built handoff come from `measure` of the client adapter; a limit the client did not measure counts as not reached, and the stop for a missing report names it. Each continuation goes through `continueSession`, which opens a fresh session of the same card in the same tree through the continuer's `continueFrom`, and stops the card once `MAX_RESTARTS` continuations are used or the continuer refuses: `continueAtContextLine` for a cheap session stopped at the context line, `continueAfterOverspend` for one stopped at the Eddies spend limit, the body-amend continuation for a cheap session that ended on a body amended since its start, the boundary continuation for a cheap session that exited with its handoff written, and `relaunchAfterTheReset` once the account's usage limit has reset. A usage limit not yet reset holds the card in `card.waiting` (`waitForTheReset`), and a ladder step that ended with a result holds it there too (`waitForApproval`), its next step waiting for the approval of its brief; a ladder card is never continued. A probe whose report names its result closes in `card.verified` (`closeProbeByReport`) with no pull request. A cheap session that ended at the Eddies warn (`publishAtEddiesWarn`) or left a commit (`publishACommit`) gets its pull request from its own tree through `scripts/nodes/launch/tree-pr.ts`. A missing report, a git refusal or a session with no result stops the card in `card.stopped`. A session that ended with no pull request, or with a stop at the context line or a handoff, goes through `stopWithoutPullRequest`, which stops only some of them: when the gate named every red as outside the change, a sandbox refusal or a timeout under load, a green gate is recorded on the tree as the session left it (`greenGateOfCard`), and neither a question nor the `stop reason:` of the session is about anything else, `retryUnderLoad` holds the card in `card.waiting` as machine overloaded, gives a cheap card its pull request through `tree-pr`, and otherwise continues it through `continueSession`; with no pull request opened and no continuer wired the card goes to `relaunchOnItsTree`, which readmits the launch task on the tree the card holds, up to `SESSION_DEATH_CAP` times; a question asked from a tree whose lockfile names packages the tree lacks is continued through `continueSession` while `MAX_RESTARTS` is not used up. Any other question stops the card in `card.stopped` with an owner wait (`stopOnQuestions`), and a session with no question and no pull request stops there too. Each card keeps its own tree, its own branch and its own pull request. This is the flow as the code runs it: a continued session reopens the same card in the same tree, and no continuation moves a session to another card. The picker and LaunchNode decision of #2645 and the resume into the next tree of #2526 change this model together with their code. A continuation claims its session slot of the machine through `scripts/core/quality/machine-sessions.ts`, the one home of the order: a freed slot goes first to a waiting continuation, then to an answer or a review, then to a new launch, on every bus of the machine. A continuation refused a slot waits in `card.waiting` with the reason `session-slot`, one event per ended session, and keeps its place until it is continued or its card no longer wants it; `launchTasks` queues no launch for a slot kept for a waiter.

```mermaid
flowchart LR
  subgraph b_entry["Entry"]
    root["main → runLaunchWorker · client adapter, both starters, the continuer, the readers"]
  end
  subgraph b_decide["Decide · bus.db"]
    candidates["launchTasks · a queued card, continueIn when it holds a tree"]
    node["LaunchNode · leases the launch task · stopOverdue in running-sessions.ts · stopEnded in ended-session.ts decides every route"]
    waiting["card.waiting · usage limit until its reset · a ladder step waits for its brief approval · machine overloaded · a continuation waits for a session slot"]
    verified["card.verified · a probe closes on its report, no pull request"]
    stopped["card.stopped · stopOnQuestions with an owner wait, missing report, git denied, no result, no pull request, MAX_RESTARTS used, continuation refused"]
  end
  subgraph b_reads["Read · what the session left"]
    continuation["continuation · reachedContextLine, stoppedOnSpend, reportedQuestions, reportedStopReason, builtHandoff, MAX_RESTARTS"]
    reportcollect["report-collect · a missing report, the reset of the usage limit the client measured"]
    bodyamend["body-amend · the body amended since the start"]
  end
  subgraph b_session["Session · the card's own tree and branch"]
    starter["ShiftCardStarter · start cuts a tree by task:start or relaunches the held one · continueFrom"]
    ladder["LadderCardStarter · one ladder step"]
    cardsession["the card session · header prompt, report and handoff in the card tree"]
  end
  subgraph b_publish["Publish · the card's own pull request"]
    treepr["tree-pr · push the card's branch, open its pull request"]
  end
  root --> node
  candidates -.->|"a queued card"| node
  node -->|"a cheap card · a fresh tree, or the held one"| starter
  node -->|"a ladder card"| ladder
  starter -->|"own tree and branch"| cardsession
  ladder -->|"own tree and branch"| cardsession
  cardsession -->|"the process is gone · stopEnded"| node
  node -.->|"stopEnded reads"| continuation
  node -.->|"stopEnded reads"| reportcollect
  node -.->|"stopEnded reads"| bodyamend
  node -->|"continueAtContextLine · context line → continueSession → continueFrom, same card, same tree"| starter
  node -->|"continueAfterOverspend · spend stop → continueSession → continueFrom, same card, same tree"| starter
  node -->|"body amended since the start, or a boundary handoff → continueSession → continueFrom, same card, same tree"| starter
  node -->|"relaunchAfterTheReset · usage limit reset → continueSession → continueFrom, same card, same tree"| starter
  node -->|"waitForTheReset · usage limit not reset"| waiting
  node -->|"waitForApproval · a ladder step with a result"| waiting
  node -->|"continueSession · no session slot free · first in the order, before an answer, a review and a new launch"| waiting
  node -->|"closeProbeByReport · a probe with its report"| verified
  node -->|"publishAtEddiesWarn or publishACommit · cheap"| treepr
  node -->|"retryUnderLoad · the gate named every red as outside the change · machine overloaded"| waiting
  node -->|"retryUnderLoad · cheap · tree-pr from its own tree"| treepr
  node -->|"retryUnderLoad · no pull request opened → continueSession → continueFrom, same card, same tree"| starter
  node -->|"relaunchOnItsTree · every red outside the change, no continuer wired · readmitted on its tree, up to SESSION_DEATH_CAP"| starter
  node -->|"a question from a tree that lacks its packages · MAX_RESTARTS left → continueSession → continueFrom, same card, same tree"| starter
  node -->|"stopOnQuestions · any other question, with an owner wait"| stopped
  node -->|"missing report, git denied, no result, no pull request, MAX_RESTARTS used, continuation refused"| stopped
```
<!-- /composition:launch -->
