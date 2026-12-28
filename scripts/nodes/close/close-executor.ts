import type { BusAfterFailure, BusCardTransitions, BusEventDraft, BusLease, BusQueueName } from '../../core/ports/bus-contract.js'
import type { CloseRepository } from '../../core/repositories/close-repository.js'
import type { CardFileStep } from '../../intake/card-archive.js'
import type { CardFields } from '../../intake/card-contract.js'
import type { WitnessDenial } from '../../policy/witness-denial.js'
import type { ProcessCwds } from '../../ports/client/contract.js'
import type { CardSession } from '../answer/answer-source.js'
import type { CalibrationRecord } from './card-calibration.js'
import { existsSync, realpathSync } from 'node:fs'
import process from 'node:process'
import { NOT_MINE, notMine } from '../../core/card/card-automaton.js'
import { ARTIFACT_KEPT, ARTIFACT_REMOVED, CARD_CLOSED, POLICY_DENIED } from '../../core/events/events.js'
import { VERIFICATION_WORDS } from '../../core/quality/verification.js'
import { archiveCardFile } from '../../intake/card-archive.js'
import { WITNESS_REASON } from '../../policy/witness-denial.js'
import { retriedGit as git } from '../../ports/git.js'
import { failureOf } from '../../ports/prepare-tree.js'
import { liveSessionHolds } from '../../ports/session-liveness.js'
import { FREE_TREE_CAPACITY, parkTree } from '../../ports/worktree.js'
import { closedCardCalibration, totalMinutes } from './card-calibration.js'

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

export interface ClosedCards {
  contractOf: (cardId: number) => CardFields | null
  sessionOf: (cardId: number) => CardSession | null
  witnessDenial: (cardId: number, pr: number | null, head: string | null) => WitnessDenial | null
}

export interface CloseRepositories {
  closes: CloseRepository
  cards: ClosedCards
}

export interface CloseParts extends CloseRepositories {
  transitions: BusCardTransitions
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

export function treeMayBeReused(closes: Pick<CloseRepository, 'treeMayBeReused'>, cardId: number, card: CardSession, cwds: () => ProcessCwds = NO_SESSION_READER): boolean {
  return closes.treeMayBeReused(cardId) && !liveSessionHolds(card.worktree, cwds)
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

function closedForThisLease(closes: CloseRepository, lease: Lease): boolean {
  if (lease.pr === null)
    return closes.cardClosed(lease.cardId) && !closes.probesToClose().includes(lease.cardId)
  return closes.closedSinceTheLastRevive(lease.cardId)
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

  close(lease: Lease): CloseOutcome {
    const { closes, cards } = this.parts
    try {
      closes.assertHeld(lease)
      if (closedForThisLease(closes, lease))
        return this.denied(lease, technical('card_closed', `card ${lease.cardId} is already closed`))
      const foreign = notMine(cards.contractOf(lease.cardId), 'close')
      if (foreign !== null)
        return this.denied(lease, technical(NOT_MINE, foreign))
      const probe = lease.pr === null ? closes.probeClosingOf(lease.cardId) : null
      const verification = probe === null ? this.parts.reported(lease.cardId, lease.pr) : probe.verification
      if (!isVerificationWord(verification))
        return this.denied(lease, technical('no_verification', `card ${lease.cardId} has ${verification === null ? `no verification: no card.verified for ${lease.pr === null ? 'its report' : `PR #${lease.pr}`}` : `'${verification}'`}, not one of ${VERIFICATION_WORDS.join(', ')}`))
      if (probe !== null)
        return this.closed(lease, verification, probe.report)
      const commit = lease.pr === null ? null : closes.mergeCommitOf(lease.pr)
      if (commit === null)
        return this.denied(lease, technical('no_merge_commit', `the bus holds no merge commit for PR #${lease.pr}`))
      const unwitnessed = cards.witnessDenial(lease.cardId, lease.pr, lease.head)
      if (unwitnessed !== null)
        return this.denied(lease, { ...technical(WITNESS_REASON, unwitnessed.detail), ...(unwitnessed.base === null ? {} : { base: unwitnessed.base }) })
      return this.closed(lease, verification, undefined, this.calibration(lease, commit))
    }
    catch (error) {
      if (closes.isStaleLease(error))
        return { kind: 'fenced', taskKey: lease.taskKey }
      if (error instanceof CardAlreadyClosed)
        return this.denied(lease, technical('card_closed', error.message))
      throw error
    }
  }

  private calibration(lease: Lease, commit: string): CalibrationRecord | null {
    const { closes, cards } = this.parts
    const card = cards.contractOf(lease.cardId)
    const numstat = card === null ? null : readMergeDiff(this.parts.mergeDiff ?? mergeDiffOf, commit)
    if (card === null || numstat === null)
      return null
    const { heartbeats, reviews, started } = closes.workOn(lease.cardId)
    return closedCardCalibration({ card: lease.cardId, size: card.size, seam: card.seam, heartbeats, reviews, numstat, minutes: totalMinutes(started, this.ts()) })
  }

  private closed(lease: Lease, verification: string, report?: string, calibration: CalibrationRecord | null = null): CloseOutcome {
    const cardFile = archiveCardFile(this.parts.parking, lease.cardId)
    const ts = this.ts()
    const { closes, transitions } = this.parts
    const event: BusEventDraft = { ts, type: CARD_CLOSED, actor: lease.actor, cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: closedEventKey(lease, closes.cardClosed(lease.cardId)), payload: { verification, ...(report === undefined ? {} : { report }), ...(calibration === null ? {} : { calibration }) }, legacy: false }
    closes.complete(transitions, ts, lease, [event], () => {
      if (closedForThisLease(closes, lease))
        throw new CardAlreadyClosed(`card ${lease.cardId} was closed before this close was recorded`)
    })
    const treeLeft = this.removeCardTree(lease)
    return { kind: 'closed', taskKey: lease.taskKey, verification, cycle: { cardFile, treeLeft } }
  }

  private removeCardTree(lease: Lease): TreeLeft | null {
    const { closes, cards, cwds } = this.parts
    const session = cards.sessionOf(lease.cardId)
    if (session === null)
      return null
    let removed: RemovedTree | null
    try {
      removed = this.trees.remove(session.worktree, treeMayBeReused(closes, lease.cardId, session, cwds))
    }
    catch (error) {
      return { path: session.worktree, left: failureOf(error) }
    }
    if (removed === null)
      return null
    const type = removed.kept ? ARTIFACT_KEPT : ARTIFACT_REMOVED
    closes.append({ ts: this.ts(), type, actor: lease.actor, cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: `${type}:${lease.cardId}:${removed.path}`, payload: { path: removed.path, by: lease.actor, dirty: removed.dirty, ...(removed.parked === undefined ? {} : { parked: removed.parked }) }, legacy: false })
    return null
  }

  private denied(lease: Lease, denial: CloseDenial): CloseOutcome {
    const ts = this.ts()
    const event: BusEventDraft = { ts, type: POLICY_DENIED, actor: 'policy', cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: `${POLICY_DENIED}:${lease.taskKey}:${lease.leaseGen}`, payload: { command: 'close', ...denial }, legacy: false }
    const next = this.parts.closes.fail(this.parts.transitions, ts, lease, { reason: denial.reason, withdraw: denial.reason === 'card_closed' || denial.reason === NOT_MINE || denial.reason === WITNESS_REASON }, this.parts.silentMs, [event])
    return { kind: 'denied', taskKey: lease.taskKey, denial, next }
  }
}
