import type { ScopedDecision } from '../core/decisions/decision-tables.js'
import type { DecisionUseReads, DropPlan } from './decisions-in-use.js'
import { DECISIONS_DROP_REQUEST, decisionsDropArguments, decisionsDropAskOf, decisionsDropCommand, USAGE_EXIT } from '../core/command-registry/owner-commands.js'
import { dropPlanOf } from './decisions-in-use.js'
import { PREFIX } from './decisions/decisions.js'

const OWNER_SHELL_SESSION = 'owner-shell'

type Say = (line: string) => void

export interface DropRequests extends DecisionUseReads {
  decisionsInForceAt: (now: Date) => ScopedDecision[]
}

export type DropRequestRun<Requests> = (requests: Requests, argv: readonly string[], now: Date, session: string, out: Say) => number

function sayWhatStays({ missing, inUse }: DropPlan, reason: string | null, err: Say): void {
  for (const decisionId of missing)
    err(`${PREFIX}D-${decisionId} is not in force; there is nothing to drop under this number`)
  for (const { decision, stops } of inUse)
    err(`${PREFIX}D-${decision.decisionId} is in use and stays in force; without it ${stops.join(', ')}; to drop it anyway: ${decisionsDropCommand({ decisions: [decision.decisionId], reason, yes: true })}`)
}

export function requestDropFromOwnerShell<Requests extends DropRequests>(args: readonly string[], usage: string, sayInTheChannel: Say, requests: Requests, now: Date, out: Say, err: Say, run: DropRequestRun<Requests>): number {
  const ask = decisionsDropAskOf(args)
  if (ask === null) {
    err(`${PREFIX}${usage}`)
    return USAGE_EXIT
  }
  const plan = dropPlanOf(ask.decisions, requests.decisionsInForceAt(now), requests, ask.yes)
  sayWhatStays(plan, ask.reason, err)
  if (plan.dropped.length === 0) {
    err(`${PREFIX}no decision to drop; nothing requested`)
    return 1
  }
  const asked = { ...ask, decisions: plan.dropped.map(({ decision }) => decision.decisionId) }
  sayInTheChannel(decisionsDropCommand(asked))
  const code = run(requests, [DECISIONS_DROP_REQUEST, ...decisionsDropArguments(asked)], now, OWNER_SHELL_SESSION, out)
  if (code !== 0)
    return code
  for (const { decision, stops } of plan.dropped)
    out(`${PREFIX}D-${decision.decisionId}: ${decision.text}${stops.length === 0 ? '' : ` (in use: without it ${stops.join(', ')})`}`)
  out(`${PREFIX}not dropped yet: bus:run deletes these decisions on its next tick; while bus:run is down they stay in force`)
  return 0
}
