import type { BusAfterFailure, BusCardTransitions, BusIdentityReader, BusLease } from '../../core/ports/bus-contract.js'
import type { ChildRun, LaunchLease, LaunchRepository } from '../../core/repositories/launch-repository.js'
import type { BusEvent } from '../../ports/bus-shapes.js'
import type { DiskReader } from '../../ports/disk.js'
import type { Isolation, IsolationReader } from '../../ports/isolation.js'
import type { SessionInput } from '../../ports/prompt-store.js'
import type { TreeOrigin } from '../../ports/worktree.js'
import type { Contour } from './card-lives.js'
import type { TreeReader } from './launch-holds.js'
import { existsSync } from 'node:fs'
import { launchStartKey, launchStartLease } from '../../core/card/card-automaton.js'
import { BOARD_ALARM, CARD_ADMITTED, CARD_STARTED, CARD_STOPPED, POLICY_DENIED } from '../../core/events/events.js'
import { messageOf } from '../../core/layout/errors.js'
import { CLIENT_REFUSED } from '../../ports/client/index.js'
import { DISK_LOW, diskLowDetail, statfsReader } from '../../ports/disk.js'
import { NO_ISOLATION } from '../../ports/isolation.js'
import { storedInput } from '../../ports/prompt-store.js'
import { heldAtFallLimit, launchableCard } from './card-lives.js'
import { fencedSessionEnd } from './fenced-session.js'
import { FELL_TWICE } from './launch-holds.js'
import { SANDBOX_UNMET } from './sandbox-contract.js'

export type { BusProcessIdentity as ProcessIdentity } from '../../core/ports/bus-contract.js'
export type { LaunchBus, LaunchEventsQuery, LaunchReads, LaunchTask, LaunchWaitAsk } from '../../core/repositories/launch-repository.js'

export const HELD_TREE_CHANGED = 'held_tree_changed'
export const LAUNCH_KIND = 'launch'

export type LaunchQueue = typeof LAUNCH_KIND

export type Lease = LaunchLease

export function launchLeaseOf(held: BusLease): Lease {
  return { ...held, queue: LAUNCH_KIND }
}

export interface QueuedLaunch {
  queue: LaunchQueue
  cardId: number
  generation: string
}

export type IdentityReader = BusIdentityReader

export type LaunchTechnicalReason = 'card_not_queued' | 'card_unreadable' | 'start_failed' | 'not_detached' | 'ladder_running' | 'ladder_fault' | typeof HELD_TREE_CHANGED | LaunchRepository['staleAdmission'] | typeof DISK_LOW | typeof NO_ISOLATION | typeof CLIENT_REFUSED | typeof SANDBOX_UNMET

export interface LaunchDenial {
  kind: 'technical'
  reason: LaunchTechnicalReason
  detail: string
  paths?: string[]
}

export interface LaunchedCard {
  session: string
  worktree: string
  branch: string
  base: string
  pid: number
  pgid: number
  step?: string
  input?: SessionInput
}

export interface StartedCard extends LaunchedCard {
  contour: Contour
}

export type CardStart = { kind: 'started', card: LaunchedCard } | { kind: 'refused', denial: LaunchDenial }

export interface HeldTree {
  worktree: string
  base: string | null
}

export type ChildExit = (exit: number | null, signal: NodeJS.Signals | null) => void

export interface QueuedCard {
  cardId: number
  lane: string | null
  returned?: string
  continueIn?: HeldTree
}

export interface CardStarter {
  start: (card: QueuedCard, ended?: ChildExit) => CardStart
  stop: (card: StartedCard) => void
  identify?: IdentityReader
}

export type LaunchOutcome
  = | { kind: 'started', taskKey: string, card: StartedCard }
    | { kind: 'denied', taskKey: string, denial: LaunchDenial, next: BusAfterFailure }
    | { kind: 'fenced', taskKey: string }

export type LaunchClientRefusal = (contour: Contour) => string | null

export interface LaunchParts {
  launches: LaunchRepository
  env: NodeJS.ProcessEnv
  cards: BusCardTransitions
  starter: CardStarter
  ladder?: CardStarter
  clock: () => Date
  silentMs: number
  disk?: DiskReader
  isolation: IsolationReader
  clientRefusal?: LaunchClientRefusal
  prompts?: string
  treeLive?: TreeReader
  treeOrigin?: (worktree: string) => TreeOrigin | null
  identity?: IdentityReader
  log?: (line: string) => void
}

const WITHDRAW_REASONS: ReadonlySet<LaunchTechnicalReason> = new Set(['card_not_queued', HELD_TREE_CHANGED, SANDBOX_UNMET, CLIENT_REFUSED])

export const LAUNCH_REFUSAL_LIFTS_ITSELF: Readonly<Record<LaunchTechnicalReason, boolean>> = {
  held_tree_changed: false,
  sandbox_unmet: false,
  client_refused: false,
  card_not_queued: true,
  card_unreadable: true,
  start_failed: true,
  not_detached: true,
  ladder_running: true,
  ladder_fault: true,
  stale_admission: true,
  disk_low: true,
  no_isolation: true,
}

function staleAdmissionDetail(launches: LaunchRepository, lease: Lease): string | null {
  const current = launches.replacingAdmission(lease.cardId, launches.generationOfKey(lease.taskKey, { queue: LAUNCH_KIND, cardId: lease.cardId }))
  return current === null ? null : `task ${lease.taskKey} is of an admission that ${CARD_ADMITTED} ${current} of card #${lease.cardId} replaced`
}

function heldTreeStart(launches: LaunchRepository, cardId: number): { worktree: string, base: unknown, branch: unknown } | undefined {
  const start = launches.events({ card: cardId, types: [CARD_STARTED], newestFirst: true }).map(row => row.data ?? {}).find(data => typeof data.worktree === 'string')
  return start === undefined ? undefined : { worktree: String(start.worktree), base: start.base, branch: start.branch }
}

function heldOnAnotherBranch(launches: LaunchRepository, cardId: number, heldBranch: unknown): boolean {
  return typeof heldBranch === 'string' && launches.bodyText(cardId) !== null && launches.cardOfBranch(heldBranch) !== cardId
}

const RELEASE_REASONS: ReadonlySet<LaunchTechnicalReason> = new Set([DISK_LOW, NO_ISOLATION])

export function technical(reason: LaunchTechnicalReason, detail: string): LaunchDenial {
  return { kind: 'technical', reason, detail }
}

export const CONTINUED_CHILD = 'continued'

export interface RecordedContinuer {
  continueFrom: (card: QueuedCard, from: StartedCard, ended?: ChildExit) => CardStart
  identify?: IdentityReader
}

export function continuedAndRecorded(launches: LaunchRepository, env: NodeJS.ProcessEnv, actor: string, startKey: string, continuer: RecordedContinuer, queued: QueuedCard, from: StartedCard): CardStart {
  const children = launches.childJournal(pid => continuer.identify?.(pid) ?? null, env)
  const run: ChildRun = { actor, taskKey: `${CONTINUED_CHILD}:${startKey}`, kind: LAUNCH_KIND, tree: from.worktree }
  const recorded: { pid: number | null } = { pid: null }
  const begun = continuer.continueFrom(queued, from, (exit, signal) => {
    if (recorded.pid !== null)
      children.ended(run, recorded.pid, exit, signal)
  })
  if (begun.kind === 'started' && children.started({ ...run, tree: begun.card.worktree }, begun.card.pid))
    recorded.pid = begun.card.pid
  return begun
}

export class LaunchExecutor {
  private readonly disk: DiskReader

  constructor(private readonly parts: LaunchParts) {
    this.disk = parts.disk ?? statfsReader()
  }

  private ts(): string {
    return this.parts.clock().toISOString()
  }

  launch(held: BusLease): LaunchOutcome {
    const lease = launchLeaseOf(held)
    const { launches } = this.parts
    const begun: { card: StartedCard | null } = { card: null }
    try {
      launches.assertHeld(lease)
      const launchable = launchableCard(launches, lease.cardId)
      if (launchable === null)
        return this.denied(lease, technical('card_not_queued', heldAtFallLimit(launches, lease.cardId) ? `card #${lease.cardId} is not launched: ${FELL_TWICE}` : `card #${lease.cardId} is no longer queued`))
      const stale = staleAdmissionDetail(launches, lease)
      if (stale !== null)
        return this.denied(lease, technical(launches.staleAdmission, stale))
      const diskLow = diskLowDetail(this.disk)
      if (diskLow !== null)
        return this.denied(lease, technical(DISK_LOW, `card #${lease.cardId} is not started: ${diskLow}`))
      const clientRefusal = this.parts.clientRefusal?.(launchable.contour) ?? null
      if (clientRefusal !== null)
        return this.denied(lease, technical(CLIENT_REFUSED, `card #${lease.cardId} is not started: ${clientRefusal}`))
      const isolation = this.parts.isolation(launchable.contour === 'cheap' ? 'launch' : 'ladder')
      if (isolation.level === 'none')
        return this.denied(lease, technical(NO_ISOLATION, `card #${lease.cardId} is not started: ${isolation.why}`))
      const starter = this.starterOf(launchable.contour)
      const child: { recorded: number | null } = { recorded: null }
      const ended: ChildExit = (exit, signal) => {
        if (child.recorded !== null)
          this.childEnded(lease, child.recorded, exit, signal)
      }
      const start = starter.start({ cardId: lease.cardId, lane: launchable.lane, ...this.heldTreeOf(lease.cardId, launchable.contour) }, ended)
      if (start.kind === 'refused')
        return this.denied(lease, start.denial)
      const card: StartedCard = { ...start.card, contour: launchable.contour }
      if (card.pgid !== card.pid) {
        starter.stop(card)
        return this.denied(lease, technical('not_detached', `card #${lease.cardId} runs as pid ${card.pid} in process group ${card.pgid}, not as its own group leader; it was stopped`))
      }
      begun.card = card
      const outcome = this.started(lease, card, starter, isolation)
      child.recorded = this.childStarted(lease, card, starter) ? card.pid : null
      return outcome
    }
    catch (error) {
      if (!launches.isStaleLease(error))
        throw error
      if (begun.card !== null)
        this.endRecordedSession(lease, begun.card)
      return { kind: 'fenced', taskKey: lease.taskKey }
    }
  }

  private endRecordedSession(lease: Lease, stopped: StartedCard): void {
    const { launches, cards } = this.parts
    launches.inTransaction(() => {
      const launch = { ts: this.ts(), actor: lease.actor, cardId: lease.cardId, taskKey: lease.taskKey }
      for (const event of fencedSessionEnd(launches, launch, stopped))
        launches.appendOnCard(cards, event)
    })
  }

  private heldTreeOf(cardId: number, contour: Contour): { continueIn?: HeldTree } {
    if (contour !== 'cheap')
      return {}
    const { launches } = this.parts
    const row = heldTreeStart(launches, cardId)
    if (row === undefined || !(this.parts.treeLive ?? existsSync)(row.worktree) || heldOnAnotherBranch(launches, cardId, row.branch))
      return {}
    return { continueIn: { worktree: row.worktree, base: typeof row.base === 'string' ? row.base : null } }
  }

  private starterOf(contour: Contour): CardStarter {
    if (contour === 'cheap')
      return this.parts.starter
    return this.parts.ladder ?? { start: () => ({ kind: 'refused', denial: technical('start_failed', 'no ladder starter is wired into this launch node') }), stop: () => {} }
  }

  private started(lease: Lease, card: StartedCard, starter: CardStarter, isolation: Exclude<Isolation, { level: 'none' }>): LaunchOutcome {
    const { launches } = this.parts
    const { input, ...started } = card
    const treeOrigin = this.parts.treeOrigin?.(card.worktree) ?? null
    const payload = { ...started, ...(treeOrigin === null ? {} : { tree_origin: treeOrigin }), isolation: isolation.level, isolationGaps: isolation.gaps, ...storedInput(this.parts.prompts, input), ...launchStartLease(lease.leaseGen) }
    const event: BusEvent = { ts: this.ts(), type: CARD_STARTED, actor: lease.actor, cardId: lease.cardId, pr: null, head: null, dedupeKey: launchStartKey(lease.taskKey, lease.leaseGen), payload, legacy: false }
    try {
      launches.completeTask(this.parts.cards, this.ts(), lease, [event], () => launchableCard(launches, lease.cardId) === null || staleAdmissionDetail(launches, lease) !== null ? `task ${lease.taskKey} is no longer due` : null)
    }
    catch (error) {
      starter.stop(card)
      throw error
    }
    return { kind: 'started', taskKey: lease.taskKey, card }
  }

  private childStarted(lease: Lease, card: StartedCard, starter: CardStarter): boolean {
    try {
      const identify = this.parts.identity ?? starter.identify
      const identity = identify === undefined ? null : identify(card.pid)
      if (identity === null) {
        this.parts.log?.(`${lease.taskKey}: session ${card.session} (pid ${card.pid}) has no identity in the process table, so its start was not recorded`)
        return false
      }
      return this.parts.launches.recordChildStarted(this.ts(), lease.actor, this.parts.env, { mode: 'child', ...identity, kind: LAUNCH_KIND, taskKey: lease.taskKey, tree: card.worktree })
    }
    catch (error) {
      this.parts.log?.(`${lease.taskKey}: the start of session ${card.session} (pid ${card.pid}) was not recorded: ${messageOf(error)}`)
      return false
    }
  }

  private childEnded(lease: Lease, pid: number, exit: number | null, signal: NodeJS.Signals | null): void {
    try {
      this.parts.launches.recordChildEnded(this.ts(), lease.actor, this.parts.env, { pid, taskKey: lease.taskKey, exit, signal })
    }
    catch (error) {
      this.parts.log?.(`${lease.taskKey}: the end of pid ${pid} was not recorded: ${messageOf(error)}`)
    }
  }

  private denied(lease: Lease, denial: LaunchDenial): LaunchOutcome {
    const ts = this.ts()
    const event: BusEvent = { ts, type: POLICY_DENIED, actor: 'policy', cardId: lease.cardId, pr: null, head: null, dedupeKey: `${POLICY_DENIED}:${lease.taskKey}:${lease.leaseGen}`, payload: { command: 'launch', ...denial }, legacy: false }
    if (RELEASE_REASONS.has(denial.reason)) {
      this.parts.launches.releaseTask(this.parts.cards, ts, lease, denial.reason, [event])
      return { kind: 'denied', taskKey: lease.taskKey, denial, next: 'queued' }
    }
    const paths = denial.paths ?? []
    const stopped: BusEvent[] = LAUNCH_REFUSAL_LIFTS_ITSELF[denial.reason]
      ? []
      : [
          { ts, type: CARD_STOPPED, actor: lease.actor, cardId: lease.cardId, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:${denial.reason}:${lease.taskKey}`, payload: { reason: 'fault', detail: `${denial.reason}: ${denial.detail}`, paths }, legacy: false },
          { ts, type: BOARD_ALARM, actor: lease.actor, cardId: lease.cardId, pr: null, head: null, dedupeKey: `${BOARD_ALARM}:${denial.reason}:${lease.taskKey}`, payload: { task_key: lease.taskKey, reason: denial.reason, detail: denial.detail, paths }, legacy: false },
        ]
    const withdraw = WITHDRAW_REASONS.has(denial.reason) || denial.reason === this.parts.launches.staleAdmission
    const next = this.parts.launches.failTask(this.parts.cards, ts, lease, { reason: denial.reason, withdraw }, this.parts.silentMs, [event, ...stopped])
    return { kind: 'denied', taskKey: lease.taskKey, denial, next }
  }
}
