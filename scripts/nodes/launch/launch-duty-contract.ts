import type { BusCardTransitions } from '../../core/ports/bus-contract.js'
import type { MachineSessions } from '../../core/quality/machine-sessions.js'
import type { LaunchRepository } from '../../core/repositories/launch-repository.js'
import type { StandingFacts } from '../../policy/standing-answers.js'
import type { Measured } from '../../ports/client/contract.js'
import type { DiskReader } from '../../ports/disk.js'
import type { IsolationReader } from '../../ports/isolation.js'
import type { PidAlive } from '../../quality/pid-alive.js'
import type { ProcessControl } from '../restart/chain-process.js'
import type { SlotFiller } from './filler.js'
import type { LaunchHost } from './host-gate.js'
import type { CardStarter, LaunchClientRefusal, LaunchOutcome, Lease, StartedCard } from './launch-executor.js'
import type { SessionContinuer } from './launch-starter.js'
import type { LimitWait } from './report-collect.js'
import type { SessionStart } from './session-continuation.js'
import { objectOrEmpty } from '../../core/events/stored-event.js'

export interface DelayStep {
  kind: 'waiting'
  taskKey: string
  reason: string
  until: string
}

export type LaunchStep = LaunchOutcome | DelayStep

export interface LaunchDutyParts {
  silentMs: number
  launches: LaunchRepository
  starter: CardStarter
  ladder?: CardStarter
  clock: () => Date
  disk?: DiskReader
  session: string
  mode: 'shadow' | 'live'
  env: NodeJS.ProcessEnv
  processes?: ProcessControl
  pidAlive?: PidAlive
  resulted?: (card: StartedCard, start: SessionStart) => boolean
  endedWith?: (start: SessionStart) => string | null
  handedOff?: (card: StartedCard, start: SessionStart) => boolean
  decisionsInForce?: () => StandingFacts['decisions']
  reportOf?: (start: SessionStart) => string | null
  collected?: (card: StartedCard, start: SessionStart) => string | null
  usageLimitedUntil?: (card: StartedCard, start: SessionStart) => Measured<LimitWait | null>
  warned?: (card: StartedCard) => boolean
  atContextLine?: (card: StartedCard) => boolean
  spendStopped?: (card: StartedCard) => boolean
  buildHandoff?: (card: StartedCard, start: SessionStart, body: string | null) => void
  publish?: (card: StartedCard, start: SessionStart) => void
  greenGate?: (card: StartedCard, start: SessionStart) => string | null
  committed?: (card: StartedCard) => boolean
  continuer?: SessionContinuer
  isolation: IsolationReader
  clientRefusal?: LaunchClientRefusal
  prompts?: string
  lanes?: () => number
  machine?: MachineSessions
  thermal?: LaunchHost['thermal']
  filler?: SlotFiller
}

export interface LaunchNodeSelf {
  actor: string
  cards: () => BusCardTransitions
  delayOn: (lease: Lease, reason: string, until: string) => DelayStep
}

export function startedCardOf(payload: string): StartedCard | null {
  const { session, worktree, branch, base, pid, pgid, contour, step } = objectOrEmpty(payload)
  if (typeof session !== 'string' || typeof worktree !== 'string' || typeof branch !== 'string' || typeof base !== 'string' || typeof pid !== 'number' || typeof pgid !== 'number' || (contour !== 'cheap' && contour !== 'ladder'))
    return null
  return { session, worktree, branch, base, pid, pgid, contour, ...(typeof step === 'string' ? { step } : {}) }
}
