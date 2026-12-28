import type { ParkedTask, Priority } from '../../../src/card/parking.js'
import type { ShiftTask } from '../../../src/card/task-file.js'
import type { Settled } from '../../core/card/card-automaton.js'
import type { BusEventRow } from '../../core/ports/bus-contract.js'
import type { FoldedLaunches, LaunchFold, LaunchRepository, LaunchSlices } from '../../core/repositories/launch-repository.js'
import { parseParkingFile, WINDOW_WHO } from '../../../src/card/parking.js'
import { isBackfill } from '../../core/card/backfill-source.js'
import { AMEND_SOURCE, CARD_MOVES, DEFERRED_CARD, isQueued, QUEUED_CARD, settledOf } from '../../core/card/card-automaton.js'
import { CARD_ADMITTED, CARD_ANSWERED, CARD_CLOSED, CARD_DROPPED, CARD_FELL, CARD_STARTED, CARD_STOPPED, GHOST_ROW, PR_CLOSED, PR_OBSERVED, PR_OPENED, TASK_REQUEUED } from '../../core/events/events.js'
import { objectOrEmpty } from '../../core/events/stored-event.js'
import { namesQueueLive } from '../../policy/live-decision.js'
import { prOf } from '../../ports/identifier-shapes.js'
import { observedDiff } from './holders.js'

export const FALLS_BEFORE_CUT = 2

export type Contour = 'cheap' | 'ladder'

const FREE_ROW = 'free'
const FAULT = 'fault'

const CARD_LIFE_TYPES = [CARD_ADMITTED, CARD_STARTED, CARD_CLOSED, CARD_STOPPED, CARD_DROPPED, GHOST_ROW, PR_OPENED, PR_OBSERVED, PR_CLOSED, TASK_REQUEUED]

function inTheCardLife(row: BusEventRow): boolean {
  return !isBackfill(row.data ?? {}) && (row.type !== TASK_REQUEUED || (row.data?.queue === 'launch' && Number.isInteger(row.data.request)))
}

function cardLifeRows(launches: LaunchRepository, after: number, through: number): LifeRow[] {
  return launches.events({ types: CARD_LIFE_TYPES, withCard: true, since: after, before: through + 1 }).filter(inTheCardLife).map(row => ({ ...row, card_id: row.card_id! }))
}

const PULL_REQUEST_ROWS = new Set<string>([PR_OPENED, PR_OBSERVED, PR_CLOSED])
const LEGACY_FALL = 'fall'

export type CardRead = (launches: LaunchRepository) => Iterable<number>

export const cardsInStates = (states: readonly string[]): CardRead => launches => [...launches.cards().cardsWithAState()].filter(([, state]) => states.includes(state)).map(([cardId]) => cardId)
export const MERGED_CARDS: CardRead = launches => launches.mergedCards()
const LEGACY_MERGED_CARDS: CardRead = launches => launches.events({ types: ['merge'], withCard: true, legacy: true }).map(row => row.card_id!)
export const ARCHIVED_CARDS: CardRead = launches => launches.archivedInState()
export const NO_LONGER_CANDIDATES: CardRead = launches => [...cardsInStates(['dropped', 'closed', 'merged', DEFERRED_CARD])(launches), ...ARCHIVED_CARDS(launches)]

interface LifeRow {
  id: number
  ts: string
  type: string
  card_id: number
  pr: number | null
  dedupe_key: string
  payload: string
}

export interface LaunchableCard { lane: string | null, contour: Contour }

export interface CardLife {
  cardId: number
  generation: string
  admittedAt: number
  admittedTs: string
  lane: string | null
  task: ShiftTask | null
  windowsToWork: boolean
  depends: number[]
  priority: Priority | null
  contour: Contour
  started: boolean
  startedAt: number | null
  freeRow: number | null
  closed: boolean
  ended: boolean
  stoppedByFault: boolean
  closedUnmergedByPr: Map<number, boolean>
  diff: string[] | null
}

const closesUnmerged = (row: LifeRow): boolean => row.type === PR_CLOSED && objectOrEmpty(row.payload).merged === false

function endedByClosedPullRequest(life: CardLife): boolean {
  const closes = [...life.closedUnmergedByPr.values()]
  return closes.length > 0 && closes.every(Boolean)
}

export const runs = (life: CardLife): boolean => life.started && !life.closed && !endedByClosedPullRequest(life)

function laneOf(payload: Record<string, unknown>): string | null {
  const lane = payload.lane ?? payload.axis
  return typeof lane === 'string' && lane !== '' ? lane : null
}

function parkedOf(row: LifeRow, payload: Record<string, unknown>): ParkedTask | null {
  if (typeof payload.text !== 'string')
    return null
  const parsed = parseParkingFile(`${row.card_id}.md`, payload.text)
  return parsed.kind === 'parked' ? parsed.parked : null
}

function generationOf(row: Pick<LifeRow, 'dedupe_key'>, payload: Record<string, unknown>): string {
  return typeof payload.admission === 'string' && payload.admission !== '' ? payload.admission : row.dedupe_key
}

export function launchGenerationOf(launches: LaunchRepository, cardId: number): string | null {
  const admitted = launches.events({ types: [CARD_ADMITTED], card: cardId, newestFirst: true, limit: 1 })[0]
  return admitted === undefined ? null : generationOf(admitted, admitted.data ?? {})
}

const contourOf = (payload: Record<string, unknown>): Contour => payload.contour === 'ladder' ? 'ladder' : 'cheap'
const dependsOf = (payload: Record<string, unknown>): number[] => Array.isArray(payload.depends) ? payload.depends.map(prOf).filter(each => each !== null) : []

function admittedAtOf(launches: LaunchRepository, row: LifeRow, payload: Record<string, unknown>): { at: number, legacyLine: boolean } {
  if (typeof payload.admission !== 'string')
    return { at: row.id, legacyLine: false }
  const source = launches.events({ keys: [payload.admission], legacy: true })[0]
  return { at: source?.id ?? row.id, legacyLine: source !== undefined }
}

interface CardLivesFold { liveDecisions: string, lives: Map<number, CardLife> }

function advanceCardLives(launches: LaunchRepository, state: CardLivesFold, after: number, through: number): void {
  const live = launches.inForceDecisions().filter(decision => namesQueueLive(decision.text, 'launch')).map(decision => decision.decisionId)
  const refold = live.join(',') !== state.liveDecisions
  if (refold)
    Object.assign(state, { liveDecisions: live.join(','), lives: new Map() })
  foldCardLives(launches, state.lives, refold ? 0 : after, through, at => live.length > 0 && live.every(decisionId => launches.decisionRecordedAfter(decisionId, at)))
}

function foldCardLives(launches: LaunchRepository, lives: Map<number, CardLife>, after: number, through: number, beforeLive: (at: number) => boolean): void {
  for (const row of cardLifeRows(launches, after, through)) {
    const life = lives.get(row.card_id)
    if (row.type === CARD_ADMITTED) {
      const payload = objectOrEmpty(row.payload)
      const running = life !== undefined && runs(life)
      const admitted = admittedAtOf(launches, row, payload)
      const legacyBeforeLive = admitted.legacyLine && beforeLive(admitted.at)
      const parked = parkedOf(row, payload)
      const ended = life?.ended === true && payload.source === AMEND_SOURCE
      lives.set(row.card_id, { cardId: row.card_id, generation: generationOf(row, payload), admittedAt: admitted.at, admittedTs: row.ts, lane: laneOf(payload), task: parked?.task ?? null, windowsToWork: parked?.who === WINDOW_WHO, depends: dependsOf(payload), priority: parked?.priority ?? null, contour: contourOf(payload), started: running, startedAt: null, freeRow: null, closed: legacyBeforeLive || ended, ended, stoppedByFault: false, closedUnmergedByPr: running ? life.closedUnmergedByPr : new Map(), diff: running ? life.diff : null })
      continue
    }
    if (life !== undefined && PULL_REQUEST_ROWS.has(row.type)) {
      if (row.pr !== null)
        life.closedUnmergedByPr.set(row.pr, closesUnmerged(row))
      if (row.type === PR_OBSERVED)
        life.diff = observedDiff(objectOrEmpty(row.payload))
      continue
    }
    if (life !== undefined && row.type === TASK_REQUEUED) {
      if (life.stoppedByFault) {
        life.started = false
        life.closed = false
        life.stoppedByFault = false
      }
      continue
    }
    if (life !== undefined && row.type === CARD_STARTED) {
      life.started = true
      life.startedAt = row.id
      life.freeRow = null
    }
    if (life !== undefined && row.type === GHOST_ROW && life.startedAt !== null && life.freeRow === null && objectOrEmpty(row.payload).state === FREE_ROW)
      life.freeRow = row.id
    if (life !== undefined && (row.type === CARD_CLOSED || row.type === CARD_STOPPED || row.type === CARD_DROPPED)) {
      life.closed = true
      life.ended = row.type !== CARD_STOPPED
      life.stoppedByFault = row.type === CARD_STOPPED && objectOrEmpty(row.payload).reason === FAULT
    }
  }
}

const CARD_LIVES: LaunchFold<CardLivesFold> = { start: () => ({ liveDecisions: '', lives: new Map() }), advance: advanceCardLives }
export const cardLivesFold = (launches: LaunchRepository): FoldedLaunches<CardLivesFold> => launches.fold(CARD_LIVES)

export function cardLives(launches: LaunchRepository): Map<number, CardLife> {
  return new Map([...cardLivesFold(launches).state().lives].map(([cardId, life]) => [cardId, { ...life, depends: [...life.depends], closedUnmergedByPr: new Map(life.closedUnmergedByPr), diff: life.diff === null ? null : [...life.diff] }]))
}

export function cardSet(launches: LaunchRepository, read: CardRead): Set<number> {
  return new Set(read(launches))
}

function answersOfASession(launches: LaunchRepository): Set<number> {
  return new Set(launches.events({ types: [CARD_ANSWERED], withCard: true }).filter(row => typeof row.data?.session === 'string').map(row => row.id))
}

export function settledCards(launches: LaunchRepository, merged: Set<number>): Settled {
  const lastOf = (types: readonly string[], legacy: boolean): Map<number, number> => new Map(launches.lastPerCard({ types: [...types], withCard: true, legacy }).map(row => [row.card_id!, row.id]))
  const projectedQueuedSince = launches.cards().stateEventsOfCardsIn([QUEUED_CARD])
  return settledOf({ merged: new Set([...merged, ...cardSet(launches, LEGACY_MERGED_CARDS)]), latestStartOrClose: lastOf(['path'], true), latestMove: lastOf(CARD_MOVES, false), projectedQueuedSince, answeredInASession: answersOfASession(launches) })
}

export function fallCounts(launches: LaunchRepository): Map<number, number> {
  const falls = new Map<number, number>()
  for (const fall of launches.events({ types: [CARD_FELL, LEGACY_FALL], withCard: true, legacy: 'either' }).filter(row => row.type === (row.legacy ? LEGACY_FALL : CARD_FELL)))
    falls.set(fall.card_id!, (falls.get(fall.card_id!) ?? 0) + 1)
  return falls
}

export function reviewDue(life: CardLife, settled: Settled): boolean {
  return life.contour === 'ladder' && life.started && !life.closed && life.freeRow !== null && !settled.merged.has(life.cardId)
}

export function atFallLimit(launches: LaunchRepository, cardId: number): boolean {
  return (fallCounts(launches).get(cardId) ?? 0) >= FALLS_BEFORE_CUT
}

export function heldAtFallLimit(launches: LaunchRepository, cardId: number): boolean {
  return atFallLimit(launches, cardId) && !cardSet(launches, NO_LONGER_CANDIDATES).has(cardId)
}

export function launchableCard(launches: LaunchRepository, cardId: number): LaunchableCard | null {
  const life = cardLives(launches).get(cardId)
  if (life === undefined || life.windowsToWork || atFallLimit(launches, cardId) || cardSet(launches, NO_LONGER_CANDIDATES).has(cardId))
    return null
  const settled = settledCards(launches, cardSet(launches, MERGED_CARDS))
  return isQueued(life, settled) || reviewDue(life, settled) ? { lane: life.lane, contour: life.contour } : null
}

function lastPerCard(slices: LaunchSlices, type: typeof CARD_ADMITTED | typeof CARD_DROPPED): Map<number, number> {
  return new Map(slices.slice(type, [], 'last-per-card').map(row => [row.card!, row.id]))
}

export function droppedCards(launches: LaunchRepository): Set<number> {
  const slices = launches.slices().where({ card: 'any' })
  const admitted = lastPerCard(slices, CARD_ADMITTED)
  return new Set([...[...lastPerCard(slices, CARD_DROPPED)].filter(([cardId, drop]) => drop > (admitted.get(cardId) ?? 0)).map(([cardId]) => cardId), ...launches.archivedInState('dropped').filter(cardId => !admitted.has(cardId))])
}

export function withAssignedLanes(launches: LaunchRepository, lives: Map<number, CardLife>): Map<number, CardLife> {
  for (const life of lives.values())
    life.lane = launches.currentLane(life.cardId) ?? life.lane
  return lives
}
