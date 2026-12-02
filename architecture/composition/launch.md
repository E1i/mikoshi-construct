# launch node

The flow below is rendered from [launch.yaml](launch.yaml). Edit the model, then run
`pnpm composition:render`; `pnpm composition:check` fails when the diagram and the model drift apart.

<!-- composition:launch -->
`main` in `scripts/nodes/launch/launch-root.ts` is the composition root of the launch node: it builds the client adapter of the bus, the `ShiftCardStarter` of `scripts/nodes/launch/launch-starter.ts` over the starter ports, the ladder starter beside it, and hands them to `runLaunchWorker`, which runs the `LaunchNode` of `scripts/nodes/launch/launch-worker.ts` on the one `bus.db`. The same starter is wired twice: as the starter that opens a card's first session and as the continuer that opens the next session of that card. The `LaunchNode` is the decision point. It leases a launch task for a queued card and starts it: a card with no held tree gets a fresh tree and branch cut by `task:start`, a card whose candidate carries `continueIn` is relaunched in the tree it already holds, after the starter refuses changed paths that neither the card's report nor the journal of its sessions owns. Between ticks `stopOverdue` watches every running session; once its process is gone, `stopEnded` reads what the session left through `scripts/nodes/launch/continuation.ts`: the Eddies journal of the session (context line, spend stop), the report, its handoff and its `question:` lines. A session that stopped at the context line or the spend limit, asked no owner question, and has restarts left under `MAX_RESTARTS` continues: the bus builds the handoff when the session wrote none, and `continueFrom` opens a fresh session of the same card in the same tree. A session that left a result publishes the card's own pull request from its own tree through `scripts/nodes/launch/tree-pr.ts`; an owner question, a missing report, a git refusal or a session with no result stops the card. Each card keeps its own tree, its own branch and its own pull request; no session moves on to another card, so the next queued card starts as its own launch task.

```mermaid
flowchart LR
  subgraph b_entry["Entry"]
    root["main → runLaunchWorker · client adapter, ShiftCardStarter as starter and continuer"]
  end
  subgraph b_decide["Decide · bus.db"]
    candidates["launch candidates · a queued card, continueIn when it holds a tree"]
    node["LaunchNode · leases the launch task, stopOverdue, stopEnded decides"]
    continuation["continuation · exitReason, context line, spend stop, handoff check, MAX_RESTARTS"]
    stopped["card.stopped · owner question, no report, git denied, no result"]
  end
  subgraph b_session["Session · the card's own tree and branch"]
    starter["ShiftCardStarter · start cuts a tree by task:start or relaunches the held one · continueFrom"]
    cardsession["the card session · header prompt, report and handoff in the card tree"]
  end
  subgraph b_publish["Publish · the card's own pull request"]
    treepr["tree-pr · push the card's branch, open its pull request"]
  end
  root --> node
  candidates -.->|"a queued card"| node
  node -->|"start"| starter
  starter -->|"own tree and branch"| cardsession
  cardsession -->|"the process is gone"| node
  node -->|"stopEnded reads what the session left"| continuation
  continuation -->|"context line or spend stop · handoff · restarts left → continueFrom, same card, same tree"| starter
  continuation -->|"a result"| treepr
  continuation -->|"owner question, no result, restarts spent"| stopped
```
<!-- /composition:launch -->
