import type { DatabaseSync } from 'node:sqlite'
import type { BusAfterFailure, BusCardTransitions, BusCloseContract, BusEventDraft, BusEventRow, BusLease, BusQueueName } from '../../core/bus-contract.js'
import type { CardEventReads } from '../../core/card-reads.js'
import type { CardFileStep } from '../../intake/card-archive.js'
import type { CardFields } from '../../intake/card-contract.js'
import type { ProcessCwds } from '../../ports/client/contract.js'
import type { CardSession } from '../answer/answer-source.js'
import type { CalibrationRecord } from './card-calibration.js'
import { existsSync, realpathSync } from 'node:fs'
import process from 'node:process'
import { BACKFILL_SOURCE } from '../../core/backfill-source.js'
import { EITHER_JOURNAL } from '../../core/bus-contract.js'
import { endsSinceTheLastRevive, NOT_MINE, notMine, STOPPED_CARD } from '../../core/card-automaton.js'
import { cardReadsOf } from '../../core/card-reads.js'
import { ARTIFACT_KEPT, ARTIFACT_REMOVED, CARD_ADMITTED, CARD_CLOSED, CARD_STARTED, CARD_VERIFIED, POLICY_DENIED, REVIEW_RECORDED, SESSION_HEARTBEAT } from '../../core/events.js'
import { VERIFICATION_WORDS } from '../../core/verification.js'
import { archiveCardFile } from '../../intake/card-archive.js'
import { cardContract } from '../../intake/card-contract.js'
import { closeWitnessDenial, WITNESS_REASON } from '../../policy/policy.js'
import { portGit as git } from '../../ports/git.js'
import { failureOf } from '../../ports/prepare-tree.js'
import { liveSessionHolds } from '../../ports/session-liveness.js'
import { FREE_TREE_CAPACITY, parkTree } from '../../ports/worktree.js'
import { cardSessionOf } from '../answer/answer-source.js'
import { closedCardCalibration, totalMinutes } from './card-calibration.js'

export type CloseBus = BusCloseContract & { cardJournal: (db: DatabaseSync) => CardEventReads }

type Lease = BusLease<BusQueueName>

export type CloseTechnicalReason = 'card_closed' | 'no_verification' | 'no_merge_commit' | typeof WITNESS_REASON | typeof NOT_MINE

export interface TreeLeft {
  path: string
  left: string
}

export interface CloseCycle {
  cardFile: CardFileStep
  treeLeft: TreeLeft | null
}

export interface CloseDenial {
  kind: 'technical'
  reason: CloseTechnicalReason
  detail: string
  base?: string
}

export type CloseOutcome
  = | { kind: 'closed', taskKey: string, verification: string, cycle: CloseCycle }
    | { kind: 'denied', taskKey: string, denial: CloseDenial, next: BusAfterFailure }
    | { kind: 'fenced', taskKey: string }

export type ReportedVerification = (cardId: number, pr: number | null) => string | null

export interface RemovedTree {
  path: string
  dirty: number
  kept: boolean
  parked?: string
}

export interface CardTreeRemover {
  remove: (worktree: string, reusable?: boolean) => RemovedTree | null
}

export interface CloseParts {
  bus: CloseBus
  db: DatabaseSync
  cards: BusCardTransitions
  reported: ReportedVerification
  clock: () => Date
  parking: string
  silentMs: number
  trees?: CardTreeRemover
  cwds?: () => ProcessCwds
  mergeDiff?: (commit: string) => string
}

function canonical(dir: string): string {
  return existsSync(dir) ? realpathSync(dir) : dir
}

function listedWorktrees(repo: string): string[] {
  return git(repo, ['worktree', 'list', '--porcelain']).split('\n').filter(line => line.startsWith('worktree ')).map(line => line.slice('worktree '.length))
}

function dirtyCount(worktree: string): number {
  return existsSync(worktree) ? git(worktree, ['status', '--porcelain']).split('\n').filter(line => line !== '').length : 0
}

const NO_SESSION_READER = (): ProcessCwds => ({ kind: 'unreadable', why: 'no reader of the client sessions was handed to the close node' })

export function treeMayBeReused(bus: CloseBus, db: DatabaseSync, cardId: number, card: CardSession, cwds: () => ProcessCwds = NO_SESSION_READER): boolean {
  return cardReadsOf(db, bus.cardJournal(db)).cardStatesAmong([cardId]).get(cardId) !== STOPPED_CARD && !liveSessionHolds(card.worktree, cwds)
}

export function parkedOrNull(repo: string, tree: string, capacity: number): string | null {
  try {
    return parkTree(git, repo, tree, capacity)
  }
  catch {
    return null
  }
}

export function gitTreeRemover(repo: string, capacity = 0): CardTreeRemover {
  return {
    remove: (worktree, reusable = false) => {
      const [, ...linked] = listedWorktrees(repo)
      const listed = linked.find(entry => canonical(entry) === canonical(worktree))
      if (listed === undefined)
        return null
      const dirty = dirtyCount(listed)
      if (dirty > 0)
        return { path: listed, dirty, kept: true }
      const parked = reusable ? parkedOrNull(repo, listed, capacity) : null
      if (parked !== null)
        return { path: listed, dirty, kept: false, parked }
      git(repo, ['worktree', 'remove', '--force', listed])
      git(repo, ['worktree', 'prune'])
      return { path: listed, dirty, kept: false }
    },
  }
}

class CardAlreadyClosed extends Error {}

function technical(reason: CloseTechnicalReason, detail: string): CloseDenial {
  return { kind: 'technical', reason, detail }
}

export function cardClosed(bus: Pick<CloseBus, 'eventsOf'>, db: DatabaseSync, cardId: number): boolean {
  return bus.eventsOf(db, { types: [CARD_CLOSED], card: cardId, legacy: EITHER_JOURNAL, newestFirst: true, limit: 1 }).length > 0
}

interface ProbeClosing {
  verification: string | null
  report: string
}

function idsPerCard(rows: readonly BusEventRow[]): Map<number | null, number[]> {
  const ids = new Map<number | null, number[]>()
  for (const row of rows)
    ids.set(row.card_id, [...ids.get(row.card_id) ?? [], row.id])
  return ids
}

function reportsAReport(row: BusEventRow): boolean {
  return row.data !== null && row.data.report !== undefined && row.data.report !== null
}

function probeClosings(bus: Pick<CloseBus, 'eventsOf'>, db: DatabaseSync): BusEventRow[] {
  const closed = idsPerCard(bus.eventsOf(db, { types: [CARD_CLOSED], withCard: true, legacy: EITHER_JOURNAL }))
  const admissions = bus.eventsOf(db, { types: [CARD_ADMITTED], withCard: true })
  const admitted = idsPerCard(admissions.filter(row => row.data?.source !== BACKFILL_SOURCE))
  const reported = bus.eventsOf(db, { types: [CARD_VERIFIED], pr: null, withCard: true }).filter(reportsAReport)
  return endsSinceTheLastRevive(reported, admissions).filter((verified) => {
    const readmitted = Math.max(0, ...(admitted.get(verified.card_id) ?? []).filter(id => id < verified.id))
    return !(closed.get(verified.card_id) ?? []).some(id => id > readmitted)
  })
}

export function probeClosingCardIds(bus: Pick<CloseBus, 'eventsOf'>, db: DatabaseSync): number[] {
  return [...new Set(probeClosings(bus, db).map(row => row.card_id!))]
}

function probeClosingOf(bus: CloseBus, db: DatabaseSync, cardId: number): ProbeClosing {
  const payload = probeClosings(bus, db).filter(each => each.card_id === cardId).at(-1)?.data ?? {}
  return { verification: typeof payload.verification === 'string' ? payload.verification : null, report: typeof payload.report === 'string' ? payload.report : '' }
}

function closedForThisLease(bus: CloseBus, db: DatabaseSync, lease: Lease): boolean {
  if (lease.pr === null)
    return cardClosed(bus, db, lease.cardId) && !probeClosingCardIds(bus, db).includes(lease.cardId)
  const closes = bus.eventsOf(db, { types: [CARD_CLOSED], card: lease.cardId, legacy: EITHER_JOURNAL })
  return endsSinceTheLastRevive(closes, bus.eventsOf(db, { types: [CARD_ADMITTED], card: lease.cardId })).length > 0
}

function closedEventKey(lease: Lease, closedOnceAlready: boolean): string {
  return closedOnceAlready ? `${CARD_CLOSED}:${lease.taskKey}` : `${CARD_CLOSED}:${lease.cardId}`
}

function isVerificationWord(word: string | null): word is string {
  return word !== null && (VERIFICATION_WORDS as readonly string[]).includes(word)
}

function mergeDiffOf(commit: string): string {
  return git(process.cwd(), ['diff', '--numstat', `${commit}^1`, commit])
}

function readMergeDiff(read: (commit: string) => string, commit: string): string | null {
  try {
    return read(commit)
  }
  catch {
    return null
  }
}

export class CloseExecutor {
  private readonly trees: CardTreeRemover

  constructor(private readonly parts: CloseParts) {
    this.trees = parts.trees ?? gitTreeRemover(process.cwd(), FREE_TREE_CAPACITY)
  }

  private ts(): string {
    return this.parts.clock().toISOString()
  }

  private cardOf(cardId: number): CardFields | null {
    return cardContract(this.parts.db, cardReadsOf(this.parts.db, this.parts.bus.cardJournal(this.parts.db)), cardId)
  }

  close(lease: Lease): CloseOutcome {
    const { bus, db } = this.parts
    try {
      bus.assertHeld(db, lease)
      if (closedForThisLease(bus, db, lease))
        return this.denied(lease, technical('card_closed', `card ${lease.cardId} is already closed`))
      const foreign = notMine(this.cardOf(lease.cardId), 'close')
      if (foreign !== null)
        return this.denied(lease, technical(NOT_MINE, foreign))
      const probe = lease.pr === null ? probeClosingOf(bus, db, lease.cardId) : null
      const verification = probe === null ? this.parts.reported(lease.cardId, lease.pr) : probe.verification
      if (!isVerificationWord(verification))
        return this.denied(lease, technical('no_verification', `card ${lease.cardId} has ${verification === null ? `no verification: no card.verified for ${lease.pr === null ? 'its report' : `PR #${lease.pr}`}` : `'${verification}'`}, not one of ${VERIFICATION_WORDS.join(', ')}`))
      if (probe !== null)
        return this.closed(lease, verification, probe.report)
      const commit = lease.pr === null ? null : bus.mergeCommitOf(db, lease.pr)
      if (commit === null)
        return this.denied(lease, technical('no_merge_commit', `the bus holds no merge commit for PR #${lease.pr}`))
      const unwitnessed = closeWitnessDenial(db, bus, lease.cardId, lease.pr, lease.head)
      if (unwitnessed !== null)
        return this.denied(lease, { ...technical(WITNESS_REASON, unwitnessed.detail), ...(unwitnessed.base === null ? {} : { base: unwitnessed.base }) })
      return this.closed(lease, verification, undefined, this.calibration(lease, commit))
    }
    catch (error) {
      if (bus.isStaleLease(error))
        return { kind: 'fenced', taskKey: lease.taskKey }
      if (error instanceof CardAlreadyClosed)
        return this.denied(lease, technical('card_closed', error.message))
      throw error
    }
  }

  private calibration(lease: Lease, commit: string): CalibrationRecord | null {
    const { bus, db } = this.parts
    const card = this.cardOf(lease.cardId)
    const numstat = card === null ? null : readMergeDiff(this.parts.mergeDiff ?? mergeDiffOf, commit)
    if (card === null || numstat === null)
      return null
    const heartbeats = bus.eventsOf(db, { types: [SESSION_HEARTBEAT], card: lease.cardId }).map(row => JSON.parse(row.payload) as Record<string, unknown>)
    const reviews = bus.eventsOf(db, { types: [REVIEW_RECORDED], card: lease.cardId }).length
    const started = bus.eventsOf(db, { types: [CARD_STARTED], card: lease.cardId, limit: 1 })[0]?.ts ?? null
    return closedCardCalibration({ card: lease.cardId, size: card.size, seam: card.seam, heartbeats, reviews, numstat, minutes: totalMinutes(started, this.ts()) })
  }

  private closed(lease: Lease, verification: string, report?: string, calibration: CalibrationRecord | null = null): CloseOutcome {
    const cardFile = archiveCardFile(this.parts.parking, lease.cardId)
    const ts = this.ts()
    const { bus } = this.parts
    const event: BusEventDraft = { ts, type: CARD_CLOSED, actor: lease.actor, cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: closedEventKey(lease, cardClosed(bus, this.parts.db, lease.cardId)), payload: { verification, ...(report === undefined ? {} : { report }), ...(calibration === null ? {} : { calibration }) }, legacy: false }
    bus.completeTask(this.parts.db, this.parts.cards, ts, lease, [event], (db) => {
      if (closedForThisLease(bus, db, lease))
        throw new CardAlreadyClosed(`card ${lease.cardId} was closed before this close was recorded`)
    })
    const treeLeft = this.removeCardTree(lease)
    return { kind: 'closed', taskKey: lease.taskKey, verification, cycle: { cardFile, treeLeft } }
  }

  private removeCardTree(lease: Lease): TreeLeft | null {
    const session = cardSessionOf(this.parts.bus, this.parts.db, lease.cardId)
    if (session === null)
      return null
    let removed: RemovedTree | null
    try {
      removed = this.trees.remove(session.worktree, treeMayBeReused(this.parts.bus, this.parts.db, lease.cardId, session, this.parts.cwds))
    }
    catch (error) {
      return { path: session.worktree, left: failureOf(error) }
    }
    if (removed === null)
      return null
    const type = removed.kept ? ARTIFACT_KEPT : ARTIFACT_REMOVED
    this.parts.bus.appendEvent(this.parts.db, { ts: this.ts(), type, actor: lease.actor, cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: `${type}:${lease.cardId}:${removed.path}`, payload: { path: removed.path, by: lease.actor, dirty: removed.dirty, ...(removed.parked === undefined ? {} : { parked: removed.parked }) }, legacy: false })
    return null
  }

  private denied(lease: Lease, denial: CloseDenial): CloseOutcome {
    const ts = this.ts()
    const event: BusEventDraft = { ts, type: POLICY_DENIED, actor: 'policy', cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: `${POLICY_DENIED}:${lease.taskKey}:${lease.leaseGen}`, payload: { command: 'close', ...denial }, legacy: false }
    const next = this.parts.bus.failTask(this.parts.db, this.parts.cards, ts, lease, { reason: denial.reason, withdraw: denial.reason === 'card_closed' || denial.reason === NOT_MINE || denial.reason === WITNESS_REASON }, this.parts.silentMs, [event])
    return { kind: 'denied', taskKey: lease.taskKey, denial, next }
  }
}
