import type { PushPolicy } from '../../../src/commands/attach/record.js'
import type { BusCatalog } from '../../ci/card-runs.js'
import type { MachineGate } from '../../core/quality/machine-sessions.js'
import type { SessionQuestion } from '../../policy/session-question.js'
import type { FailedJobLog } from '../../ports/ci-reading.js'
import type { ClientAdapter, Measured, RoleStamp, SessionTool } from '../../ports/client/contract.js'
import type { AnswerInput } from '../../ports/prompt-store.js'
import type { UnselectedWitness } from '../../ports/witnesses.js'
import type { WidenedPath, worktreeCoverage } from '../launch/tree-pr-widening.js'
import type { AnswerChildren, AnswererBus } from './answer-bus.js'
import type { AnswerSource, CardSession, Lease } from './answer-source.js'
import type { CardConcept, Importers } from './concept-scope.js'
import type { AnswerRun } from './duties/client.js'
import type { FindingProof } from './finding-proofs.js'
import type { GateDecision, StepSeconds } from './round-timer.js'
import type { ProbeTree } from './stream-edits.js'

export const PREFIX = '[bus:answer] '

export interface AnswerRequest {
  lease: Lease
  source: AnswerSource
  widened: string | null
  card: CardSession
  fresh?: boolean
  outsideTouches?: (paths: readonly string[]) => string[]
  allowances?: readonly string[]
  concept?: CardConcept | null
  findingsToProve?: readonly string[]
  stepped?: (steps: StepSeconds) => void
}

export interface Answered {
  session: string
  resumed: boolean
  atContextWarn?: boolean
  before: string | null
  after: string | null
  owner: SessionQuestion | null
  tokens?: number | null
  input?: AnswerInput
  steps?: StepSeconds
  widenedInConcept?: string[]
  noViolationFreePath?: boolean
  proofs?: FindingProof[]
  gateDecision?: GateDecision | null
  gate?: readonly string[]
  offFormGateCommands?: string[]
  removedProbes?: string[]
}

export type Answerer = (request: AnswerRequest) => Promise<Answered>

export type CardText = (cardId: number) => string | null

export interface AnswererTools {
  client: ClientAdapter
  env?: NodeJS.ProcessEnv
  cardText: CardText
  cardTools?: (cardId: number, cardBody: string | null) => readonly SessionTool[]
  available: (card: CardSession) => boolean
  remoteHead: (card: CardSession) => string | null
  spawn: (run: AnswerRun) => Promise<number>
  newSession: () => string
  publish: (card: CardSession, commitMessage: string, lease?: Lease) => void
  unselected?: (card: CardSession, cardBody: string | null) => UnselectedWitness[]
  pushPolicy?: (card: CardSession) => PushPolicy
  pulse?: AnswerPulse
  context?: (session: string) => number | null
  contextWarn?: (size: string | null) => number | null
  spent?: (session: string) => number | null
  spendWarn?: () => number | null
  overspent?: (card: CardSession) => boolean
  startOverhead?: (card: CardSession) => Measured<number>
  greenGate?: (card: CardSession, cardId: number) => string | null
  catalog?: () => BusCatalog
  diff?: (card: CardSession) => string | null
  ciLog?: (card: CardSession, head: string) => FailedJobLog | null
  held?: (lease: Lease) => boolean
  pending?: (card: CardSession) => string[]
  coverage?: (card: CardSession) => ReturnType<typeof worktreeCoverage>
  importers?: (card: CardSession) => Importers
  followed?: (lease: Lease, paths: readonly string[]) => void
  listWidened?: (pr: number, widened: readonly WidenedPath[]) => void
  localHead?: (card: CardSession) => string | null
  now: () => number
  machine?: MachineGate
  children?: AnswerChildren
  underLoad?: Pick<AnswererBus, 'timeoutUnderLoadOutside' | 'machineOverloadedLine'>
  probeTree?: (card: CardSession) => ProbeTree
}

export type AnswerPulse = (lease: Lease, session: string, stamp: RoleStamp) => void
