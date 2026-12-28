import type { EventType, REVIVE_SOURCE } from '../../../core/events/events.js'
import type { StoredEvent, WaitLift } from '../../../core/events/stored-event.js'
import type { BusLease } from '../../../core/ports/bus-contract.js'
import type { BACKFILL_SOURCE } from '../../../ports/identifier-shapes.js'

export const QUEUE_NAMES = ['review', 'update', 'merge', 'answer', 'launch', 'restart', 'close', 'witness', 'quality', 'vitest'] as const

export type Queue = typeof QUEUE_NAMES[number]

export interface QueuedTask {
  queue: Queue
  cardId: number
  pr?: number
  head?: string
  generation?: string
  input?: { prBody: string, cardBody: string | null }
  stop?: number
  cardBody?: string
  base?: string
  prBody?: string
  action?: string
  decision?: number
}

export type Lease = BusLease<Queue>

export interface TaskRow {
  id: number
  task_key: string
  queue: Queue
  card_id: number
  pr: number | null
  head: string | null
  state: string
  lease_gen: number
  lease_until: string | null
  failures: number
  event_id: number
}

export interface PullHead {
  pr: number
  state: string | null
  head: string | null
}

export interface LeaseOrder {
  onePerCard: boolean
  firstCards: readonly number[]
}

export interface HeldByExecutors {
  tasks: readonly string[]
  cards: readonly number[]
  prs: readonly number[]
}

export interface HolderStart {
  pid: number
  started: string
}

export interface QueueStarter {
  worker: string
  pid: number
  generation: string
}

export type LiveIdentity = ((pid: number) => { lstart: string } | null) | undefined

export interface WorkerStart {
  worker: string
  pid: number
  started: string
  instance: string
  generation: string
  pgid: number | null
  lstart: string
}

export interface ExecutorStart {
  mode: 'child' | 'inline'
  instance: string
  generation: string
  pid: number
  pgid: number
  lstart: string
  kind: string
  taskKey: string
  tree: string | null
}

export interface ExecutorEnd {
  instance: string
  pid: number
  taskKey: string
  exit: number | null
  signal: string | null
}

export interface RegisteredExecutor {
  mode: string
  instance: string
  pid: number
  lstart: string
  kind: string
  taskKey: string
  tree: string | null
}

export type ExecutorAlive = ((executor: RegisteredExecutor) => boolean) | undefined

export type EventsOf = (types: readonly string[]) => readonly StoredEvent[]

export interface QueueHolder {
  worker: string
  pid: number
  lstart: string
  generation: string
}

export interface LiftAsk {
  pr?: number
  lift?: WaitLift
}

export const TASK_ENQUEUED: EventType = 'task.enqueued'
export const TASK_SUPERSEDED: EventType = 'task.superseded'
export const TASK_REQUEUED: EventType = 'task.requeued'
export const TASK_WITHDRAWN: EventType = 'task.withdrawn'
export const TASK_LEASED: EventType = 'task.leased'
export const TASK_RENEWED: EventType = 'task.renewed'
export const TASK_RELEASED: EventType = 'task.released'
export const TASK_COMPLETED: EventType = 'task.completed'
export const TASK_FAILED: EventType = 'task.failed'
export const TASK_EXPIRED: EventType = 'task.expired'
export const SESSION_HEARTBEAT: EventType = 'session.heartbeat'
export const BOARD_ALARM: EventType = 'board.alarm'
export const CARD_STOPPED: EventType = 'card.stopped'
export const CARD_ADMITTED: EventType = 'card.admitted'
export const CARD_VERIFIED: EventType = 'card.verified'
export const MERGE_DONE: EventType = 'merge.done'
export const PR_CLOSED: EventType = 'pr.closed'
export const PR_OPENED: EventType = 'pr.opened'
export const PR_OBSERVED: EventType = 'pr.observed'
export const MAIN_ADVANCED: EventType = 'main.advanced'
export const CHILD_STARTED: EventType = 'child.started'
export const CHILD_ENDED: EventType = 'child.ended'
export const SIGNAL_SENT: EventType = 'signal.sent'
export const WORKER_STARTED: EventType = 'worker.started'
export const WORKER_RETIRING: EventType = 'worker.retiring'
export const GENERATION_ENDED: EventType = 'generation.ended'
export const LEASES_DRAINING: EventType = 'leases.draining'
export const SUPERVISOR_RESTARTED: EventType = 'supervisor.restarted'
export const NODE_DETECTED: EventType = 'node.detected'
export const PROCESS_HEARTBEAT: EventType = 'process.heartbeat'
export const WITNESS_RECORDED: EventType = 'witness.recorded'
export const REVIEW_RECORDED: EventType = 'review.recorded'
export const MERGE_BEFORE_THE_BUS = 'merge'
export const BACKFILLED: typeof BACKFILL_SOURCE = 'backfill'
export const REVIVED: typeof REVIVE_SOURCE = 'revive'

export const LEASE_MS = 30 * 60_000
export const RENEW_MS = 10 * 60_000
export const HANDOVER_DEADLINE_MS = LEASE_MS
export const DERIVE_EVERY_TICKS = 5
export const RETIRED_UNSTARTED = 'retired_unstarted'
export const RETIRED_FIELD = 'retired'
export const FAILURES_TO_STOP = 3
export const LEASED = 'leased'
export const COMPLETED = 'completed'
export const STOPPED = 'stopped'
export const LEASE_EXPIRED = 'lease_expired'
export const HOLDER_STOPPED = 'holder_stopped'
export const RESTART_CUT = 'restart_cut'
export const HOLDER_DEAD = 'holder_dead'
export const WORKER_HUNG = 'worker_hung'
export const HOLDER_UNPROVEN = 'holder_unproven'
export const QUEUE_HELD = 'queue_held'
export const LEASE_NOT_RECORDED = 'lease_not_recorded'
export const STALE_ADMISSION = 'stale_admission'
export const MERGE_REFUSED = 'merge_refused'
export const DOWNGRADE_WAIT_OPEN = 'downgrade_wait_open'
export const LAUNCH_STOP_WITH_NO_PULL_REQUEST = 'card.stopped:no-pull-request:'
export const CARD_ANSWERED: EventType = 'card.answered'
export const CARD_STARTED: EventType = 'card.started'
export const CARD_CLOSED: EventType = 'card.closed'
export const CARD_DROPPED: EventType = 'card.dropped'
export const UPDATE_DONE: EventType = 'update.done'
export const CI_RERUN_REQUESTED: EventType = 'ci.rerun.requested'
export const LANE_ASSIGNED: EventType = 'lane.assigned'
export const INTAKE_EVENT = 'intake'
export const INTAKE_MOVE_EVENT = 'intake-move'
export const QUESTION_AGENT = 'question.agent'
export const QUESTION_OWNER = 'question.owner'
export const QUEUED = 'queued'
export const WITHDRAWN = 'withdrawn'
export const SUPERSEDED = 'superseded'
export const POLICY = 'policy'
export const SAME_START_WITHIN_MS = 2_000
export const BOARD_TIMER_PROCESS = 'bus:board-timer'
export const OPEN_FOR_OTHER_PROCESSES = 'PRAGMA busy_timeout = 30000; PRAGMA journal_mode = WAL;'

export const IN_ARRIVAL_ORDER: LeaseOrder = { onePerCard: false, firstCards: [] }
export const HELD_BY_NOBODY: HeldByExecutors = { tasks: [], cards: [], prs: [] }
export const QUEUES_IN_THE_CARD_TREE: readonly Queue[] = ['answer', 'launch']
export const QUEUES_IN_THE_NODE_PROCESS: readonly Queue[] = ['update', 'merge', 'close']
export const QUEUES_OF_A_GENERATION: readonly Queue[] = ['launch', 'quality', 'vitest']
export const QUEUES_OF_A_CARD_BODY: readonly Queue[] = ['answer', 'witness', 'close']
export const QUEUES_OF_AN_ACTION: readonly Queue[] = ['answer', 'update']
export const QUEUES_OF_A_DECISION: readonly Queue[] = ['answer', 'merge', 'update']
export const QUEUES_REOPENED_AFTER_COMPLETION: readonly Queue[] = ['answer', 'update']
export const REOPENED_BY_THE_CARD_DECISION = 'card_decision'
export const FAKE_BOARD_PERIOD_MS = 10_000
