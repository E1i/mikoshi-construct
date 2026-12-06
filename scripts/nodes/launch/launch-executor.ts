import type { DatabaseSync } from 'node:sqlite'
import type { BusEvent } from '../../core/db.js'
import type { AfterFailure, CardTransitions, Lease } from '../../core/lease.js'
import type { ChildRun, IdentityReader } from '../../core/node.js'
import type { DiskReader } from '../../ports/disk.js'
import type { Isolation, IsolationReader } from '../../ports/isolation.js'
import type { SessionInput } from '../../ports/prompt-store.js'
import type { TreeOrigin } from '../../ports/worktree.js'
import type { CardEventReader } from '../../supervisor/readmission.js'
import type { Contour, TreeReader } from './launch-candidates.js'
import { existsSync } from 'node:fs'
import process from 'node:process'
import { launchStartKey, launchStartLease } from '../../core/card-automaton.js'
import { cardBodyText, cardOfBranch } from '../../core/card-bodies.js'
import { inTransaction } from '../../core/db.js'
import { messageOf } from '../../core/errors.js'
import { events } from '../../core/events-query.js'
import { CARD_ADMITTED, CARD_STARTED, CARD_STOPPED, POLICY_DENIED } from '../../core/events.js'
import { generationOfKey } from '../../core/identifiers.js'
import { assertHeld, completeTask, failTask, releaseTask, StaleLease } from '../../core/lease.js'
import { ChildLog, instanceOf, recordChildEnded, recordChildStarted } from '../../core/node.js'
import { STALE_ADMISSION } from '../../core/queue.js'
import { DISK_LOW, diskLowDetail, statfsReader } from '../../ports/disk.js'
import { NO_ISOLATION } from '../../ports/isolation.js'
import { storedInput } from '../../ports/prompt-store.js'
import { fencedSessionEnd } from './fenced-session.js'
import { launchableCard } from './launch-candidates.js'

export const HELD_TREE_CHANGED = 'held_tree_changed'
export const LAUNCH_KIND = 'launch'

export type LaunchTechnicalReason = 'card_not_queued' | 'card_unreadable' | 'start_failed' | 'not_detached' | 'ladder_running' | 'ladder_fault' | typeof HELD_TREE_CHANGED | typeof STALE_ADMISSION | typeof DISK_LOW | typeof NO_ISOLATION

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
  continueIn?: HeldTree
}

export interface CardStarter {
  start: (card: QueuedCard, ended?: ChildExit) => CardStart
  stop: (card: StartedCard) => void
  identify?: IdentityReader
}

export type LaunchOutcome
  = | { kind: 'started', taskKey: string, card: StartedCard }
    | { kind: 'denied', taskKey: string, denial: LaunchDenial, next: AfterFailure }
    | { kind: 'fenced', taskKey: string }

export interface LaunchParts {
  db: DatabaseSync
  cards: CardTransitions
  starter: CardStarter
  ladder?: CardStarter
  clock: () => Date
  silentMs: number
  disk?: DiskReader
  isolation: IsolationReader
  prompts?: string
  treeLive?: TreeReader
  treeOrigin?: (worktree: string) => TreeOrigin | null
  identity?: IdentityReader
  log?: (line: string) => void
}

const WITHDRAW_REASONS: ReadonlySet<LaunchTechnicalReason> = new Set(['card_not_queued', HELD_TREE_CHANGED, STALE_ADMISSION])

function admissionOfRow(row: { dedupe_key: string, data?: Record<string, unknown> | null }): string {
  const admission = row.data?.admission
  return typeof admission === 'string' && admission !== '' ? admission : row.dedupe_key
}

function ofTheAdmission(generation: string, admission: string): boolean {
  return generation === admission || generation.startsWith(`${admission}:`)
}

export function replacingAdmission(db: DatabaseSync, cardId: number, generation: string | undefined): string | null {
  if (generation === undefined)
    return null
  const admissions = events(db, { types: [CARD_ADMITTED], card: cardId }).map(admissionOfRow)
  const current = admissions.at(-1)
  return current !== undefined && !ofTheAdmission(generation, current) && admissions.some(admission => ofTheAdmission(generation, admission)) ? current : null
}

function staleAdmissionDetail(db: DatabaseSync, lease: Lease): string | null {
  const current = replacingAdmission(db, lease.cardId, generationOfKey(lease.taskKey, { queue: LAUNCH_KIND, cardId: lease.cardId }))
  return current === null ? null : `task ${lease.taskKey} is of an admission that ${CARD_ADMITTED} ${current} of card #${lease.cardId} replaced`
}

function heldTreeStart(db: DatabaseSync, cardId: number): { worktree: string, base: unknown, branch: unknown } | undefined {
  const start = events(db, { card: cardId, types: [CARD_STARTED], newestFirst: true }).map(row => row.data ?? {}).find(data => typeof data.worktree === 'string')
  return start === undefined ? undefined : { worktree: String(start.worktree), base: start.base, branch: start.branch }
}

function heldOnAnotherBranch(db: DatabaseSync, cardId: number, heldBranch: unknown): boolean {
  return typeof heldBranch === 'string' && cardBodyText(db, cardId) !== null && cardOfBranch(db, heldBranch) !== cardId
}

const RELEASE_REASONS: ReadonlySet<LaunchTechnicalReason> = new Set([DISK_LOW, NO_ISOLATION])

export function cardEventReader(db: DatabaseSync): CardEventReader {
  return { events: query => events(db, query) }
}

export function technical(reason: LaunchTechnicalReason, detail: string): LaunchDenial {
  return { kind: 'technical', reason, detail }
}

export const CONTINUED_CHILD = 'continued'

export interface RecordedContinuer {
  continueFrom: (card: QueuedCard, from: StartedCard, ended?: ChildExit) => CardStart
  identify?: IdentityReader
}

export function continuedAndRecorded(db: DatabaseSync, actor: string, startKey: string, continuer: RecordedContinuer, queued: QueuedCard, from: StartedCard): CardStart {
  const children = new ChildLog(write => write(db), pid => continuer.identify?.(pid) ?? null, () => new Date(), process.env)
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

  launch(lease: Lease): LaunchOutcome {
    const begun: { card: StartedCard | null } = { card: null }
    try {
      assertHeld(this.parts.db, lease)
      const launchable = launchableCard(this.parts.db, lease.cardId)
      if (launchable === null)
        return this.denied(lease, technical('card_not_queued', `card #${lease.cardId} is no longer queued`))
      const stale = staleAdmissionDetail(this.parts.db, lease)
      if (stale !== null)
        return this.denied(lease, technical(STALE_ADMISSION, stale))
      const diskLow = diskLowDetail(this.disk)
      if (diskLow !== null)
        return this.denied(lease, technical(DISK_LOW, `card #${lease.cardId} is not started: ${diskLow}`))
      const isolation = this.parts.isolation()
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
      if (!(error instanceof StaleLease))
        throw error
      if (begun.card !== null)
        this.endRecordedSession(lease, begun.card)
      return { kind: 'fenced', taskKey: lease.taskKey }
    }
  }

  private endRecordedSession(lease: Lease, stopped: StartedCard): void {
    inTransaction(this.parts.db, () => {
      const launch = { ts: this.ts(), actor: lease.actor, cardId: lease.cardId, taskKey: lease.taskKey }
      for (const event of fencedSessionEnd(cardEventReader(this.parts.db), launch, stopped))
        this.parts.cards.appendedOnCard(this.parts.db, event)
    })
  }

  private heldTreeOf(cardId: number, contour: Contour): { continueIn?: HeldTree } {
    if (contour !== 'cheap')
      return {}
    const row = heldTreeStart(this.parts.db, cardId)
    if (row === undefined || !(this.parts.treeLive ?? existsSync)(row.worktree) || heldOnAnotherBranch(this.parts.db, cardId, row.branch))
      return {}
    return { continueIn: { worktree: row.worktree, base: typeof row.base === 'string' ? row.base : null } }
  }

  private starterOf(contour: Contour): CardStarter {
    if (contour === 'cheap')
      return this.parts.starter
    return this.parts.ladder ?? { start: () => ({ kind: 'refused', denial: technical('start_failed', 'no ladder starter is wired into this launch node') }), stop: () => {} }
  }

  private started(lease: Lease, card: StartedCard, starter: CardStarter, isolation: Exclude<Isolation, { level: 'none' }>): LaunchOutcome {
    const { input, ...started } = card
    const treeOrigin = this.parts.treeOrigin?.(card.worktree) ?? null
    const payload = { ...started, ...(treeOrigin === null ? {} : { tree_origin: treeOrigin }), isolation: isolation.level, isolationGaps: isolation.gaps, ...storedInput(this.parts.prompts, input), ...launchStartLease(lease.leaseGen) }
    const event: BusEvent = { ts: this.ts(), type: CARD_STARTED, actor: lease.actor, cardId: lease.cardId, pr: null, head: null, dedupeKey: launchStartKey(lease.taskKey, lease.leaseGen), payload, legacy: false }
    try {
      completeTask(this.parts.db, this.parts.cards, this.ts(), lease, [event], (db) => {
        if (launchableCard(db, lease.cardId) === null || staleAdmissionDetail(db, lease) !== null)
          throw new StaleLease(`task ${lease.taskKey} is no longer due`)
      })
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
      return recordChildStarted(this.parts.db, this.ts(), lease.actor, { mode: 'child', ...instanceOf(process.env), ...identity, kind: LAUNCH_KIND, taskKey: lease.taskKey, tree: card.worktree })
    }
    catch (error) {
      this.parts.log?.(`${lease.taskKey}: the start of session ${card.session} (pid ${card.pid}) was not recorded: ${messageOf(error)}`)
      return false
    }
  }

  private childEnded(lease: Lease, pid: number, exit: number | null, signal: NodeJS.Signals | null): void {
    try {
      recordChildEnded(this.parts.db, this.ts(), lease.actor, { instance: instanceOf(process.env).instance, pid, taskKey: lease.taskKey, exit, signal })
    }
    catch (error) {
      this.parts.log?.(`${lease.taskKey}: the end of pid ${pid} was not recorded: ${messageOf(error)}`)
    }
  }

  private denied(lease: Lease, denial: LaunchDenial): LaunchOutcome {
    const ts = this.ts()
    const event: BusEvent = { ts, type: POLICY_DENIED, actor: 'policy', cardId: lease.cardId, pr: null, head: null, dedupeKey: `${POLICY_DENIED}:${lease.taskKey}:${lease.leaseGen}`, payload: { command: 'launch', ...denial }, legacy: false }
    if (RELEASE_REASONS.has(denial.reason)) {
      releaseTask(this.parts.db, this.parts.cards, ts, lease, denial.reason, [event])
      return { kind: 'denied', taskKey: lease.taskKey, denial, next: 'queued' }
    }
    const stopped: BusEvent[] = denial.reason === HELD_TREE_CHANGED
      ? [{ ts, type: CARD_STOPPED, actor: lease.actor, cardId: lease.cardId, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:${HELD_TREE_CHANGED}:${lease.taskKey}`, payload: { reason: 'fault', detail: `${HELD_TREE_CHANGED}: ${denial.detail}`, paths: denial.paths ?? [] }, legacy: false }]
      : []
    const next = failTask(this.parts.db, this.parts.cards, ts, lease, { reason: denial.reason, withdraw: WITHDRAW_REASONS.has(denial.reason) }, this.parts.silentMs, [event, ...stopped])
    return { kind: 'denied', taskKey: lease.taskKey, denial, next }
  }
}
