import type { DatabaseSync } from 'node:sqlite'
import type { ParkedTask, Priority } from '../../../src/card/parking.js'
import type { ShiftTask } from '../../../src/card/task-file.js'
import type { BusEventRow } from '../../core/bus-contract.js'
import type { DependencyReadings, Settled } from '../../core/card-automaton.js'
import type { HoldReads, SessionStopCode } from '../../core/card-hold.js'
import type { MachineClaimant, MachineHold, MachineSessions } from '../../core/machine-sessions.js'
import type { Holder } from './holders.js'
import type { LaunchHost } from './host-gate.js'
import type { CursorFoldOf, LaunchReads, LaunchSlices, QueuedLaunch } from './launch-executor.js'
import type { OverlapHold } from './overlap.js'
import type { ConceptWidening } from './tree-pr.js'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { parseParkingFile, PRIORITIES, WINDOW_WHO } from '../../../src/card/parking.js'
import { isBackfill } from '../../core/backfill-source.js'
import { AMEND_SOURCE, CARD_MOVES, dependencyReadings as coreDependencyReadings, DEFERRED_CARD, generationQueuedBy, isQueued, QUEUED_CARD, settledOf, unsatisfiedDependencies } from '../../core/card-automaton.js'
import { bodyNotFoldedYet, pathsOutsideTheBody } from '../../core/card-bodies.js'
import { cardHoldOn, outsideTouchesReason, pathsStillOutsideOn, SESSION_STOP_CODES } from '../../core/card-hold.js'
import { cardReadsOf } from '../../core/card-reads.js'
import { CARD_ADMITTED, CARD_ANSWERED, CARD_CLOSED, CARD_CONTINUED, CARD_DROPPED, CARD_FELL, CARD_STARTED, CARD_STOPPED, CARD_WAITING, COMMAND_EXECUTED, DECISION_RECORDED, GHOST_ROW, LANE_HELD, OUTSIDE_TOUCHES, OWNER_WAIT_OPENED, PR_CLOSED, PR_OBSERVED, PR_OPENED, QUESTION_OWNER, SESSION_HEARTBEAT, TASK_REQUEUED } from '../../core/events.js'
import { busNameOfDb, machineHoldLine, machineSessions } from '../../core/machine-sessions.js'
import * as prs from '../../core/pr-readings.js'
import { objectOrEmpty } from '../../core/stored-event.js'
import { decisionRecordedAfter, inForceDecisions } from '../../policy/decisions/index.js'
import { namesQueueLive } from '../../policy/live-decision.js'
import { asksOnlyAbout } from '../../policy/shards.js'
import { matchGlob } from '../../policy/shredder/glob.js'
import { OWNER_MERGES } from '../../policy/touch-scope.js'
import { ownerGlobs } from '../../policy/widening.js'
import { thermalFree, UNREAD_THERMAL } from '../../ports/host-thermal.js'
import { prOf } from '../../ports/identifier-shapes.js'
import { isAlive } from '../../quality/lock.js'
import { beatsLive } from '../../supervisor/liveness-sites.js'
import { waitOnNeverMergingDependencies } from './dependency-alarms.js'
import { dependsReach, holderOf, HoldRule, observedDiff, pullRequestHold, unclearField } from './holders.js'
import { chainLaneNumber, heldByStall, ownerMergeHolders, releaseRankOf, repositoryLanes, stalledCards, startOrder, withoutDerived } from './lane-assign.js'
import { overlapHold, overlapPath, OverlapVerdict } from './overlap.js'
import { releaseScopeOf } from './release-scope.js'
import { sharedAppendFiles } from './shared-files.js'
import { StartPick } from './start-pick.js'
import { CONCEPT_RULES, conceptWidening, isNewFile } from './tree-pr.js'

export const FALLS_BEFORE_CUT = 2
export const PLANNED_STALL_MINUTES = 15
export const HELD_AT_THE_EXIT = 'held'
const MINUTE_MS = 60_000
const HOLDS = new HoldRule(PRIORITIES)
const START_PICK = new StartPick(PRIORITIES[0])

export type Contour = 'cheap' | 'ladder'

const FREE_ROW = 'free'
const FAULT = 'fault'

const CARD_LIFE_TYPES = [CARD_ADMITTED, CARD_STARTED, CARD_CLOSED, CARD_STOPPED, CARD_DROPPED, GHOST_ROW, PR_OPENED, PR_OBSERVED, PR_CLOSED, TASK_REQUEUED]

function inTheCardLife(row: BusEventRow): boolean {
  return !isBackfill(row.data ?? {}) && (row.type !== TASK_REQUEUED || (row.data?.queue === 'launch' && Number.isInteger(row.data.request)))
}

function cardLifeRows(bus: LaunchReads, db: DatabaseSync, after: number, through: number): LifeRow[] {
  return bus.events(db, { types: CARD_LIFE_TYPES, withCard: true, since: after, before: through + 1 }).filter(inTheCardLife).map(row => ({ ...row, card_id: row.card_id! }))
}

const PULL_REQUEST_ROWS = new Set<string>([PR_OPENED, PR_OBSERVED, PR_CLOSED])
const LEGACY_FALL = 'fall'
const OPEN_TASK_STATES: readonly string[] = ['queued', 'leased']

type CardRead = (bus: LaunchReads, db: DatabaseSync) => Iterable<number>

const openCardPrs = (db: DatabaseSync): prs.PrRow[] => prs.all(db).filter(row => row.state === 'open' && row.card_id !== null)
const cardsInStates = (states: readonly string[]): CardRead => (bus, db) => [...cardReadsOf(db, bus.cardReads(db)).cardsWithAState()].filter(([, state]) => states.includes(state)).map(([cardId]) => cardId)
const MERGED_CARDS: CardRead = (_bus, db) => prs.mergedCards(db)
const LEGACY_MERGED_CARDS: CardRead = (bus, db) => bus.events(db, { types: ['merge'], withCard: true, legacy: true }).map(row => row.card_id!)
const OPEN_LAUNCHES: CardRead = (bus, db) => bus.tasksOfQueue(db, 'launch').filter(task => OPEN_TASK_STATES.includes(task.state)).map(task => task.card_id)
const OPEN_PR_CARDS: CardRead = (_bus, db) => openCardPrs(db).map(row => row.card_id!)
const ENDED_CARDS = cardsInStates(['dropped', 'closed', 'merged', 'stopped'])
const ARCHIVED_CARDS: CardRead = (bus, db) => bus.archivedInState(db)
const NO_LONGER_CANDIDATES: CardRead = (bus, db) => [...cardsInStates(['dropped', 'closed', 'merged', DEFERRED_CARD])(bus, db), ...ARCHIVED_CARDS(bus, db)]

export type TreeReader = (worktree: string) => boolean

export interface HeldSessionStop { code: SessionStopCode, stop: number, paths: string[] }

export interface WindowQuestion { question: string, decision: string }

const WINDOW_QUESTION_LINE = /^window-question:([^·\n]+)·[ \t]*(D-\d+)[ \t]*$/gm

export function reportedWindowQuestions(report: string | null): WindowQuestion[] {
  return [...(report ?? '').matchAll(WINDOW_QUESTION_LINE)].map(line => ({ question: line[1]!.trim(), decision: line[2]! })).filter(asked => asked.question !== '')
}

const stopCodeOf = (value: unknown): SessionStopCode | null => SESSION_STOP_CODES.find(code => code === value) ?? null
const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((each): each is string => typeof each === 'string') : []

function ownerPathHere(): (file: string) => boolean {
  try {
    const globs = ownerGlobs(readFileSync(join(process.cwd(), OWNER_MERGES), 'utf8'))
    return file => globs.some(glob => matchGlob(glob, file))
  }
  catch {
    return () => true
  }
}

export function ruledOnTheCard(bus: LaunchReads, db: DatabaseSync, cardId: number, outside: readonly string[]): ConceptWidening & { admission: number | null } {
  const body = outside.length === 0 ? null : cardReadsOf(db, bus.cardReads(db)).admittedBodyOf(cardId)
  if (body === null)
    return { widened: [], outside: [...outside], admission: null }
  return { ...conceptWidening(outside, { touches: strings(body.touches), creates: strings(body.creates), ownerPath: ownerPathHere() }, CONCEPT_RULES), admission: body.admission_event_id }
}

export function ruledOnTheAsked(bus: LaunchReads, db: DatabaseSync, cardId: number, worktree: string, asked: { widen: readonly string[], dropped: readonly string[] }): ReturnType<typeof ruledOnTheCard> & { dropped: string[] } {
  const [existing, missing] = [ruledOnTheCard(bus, db, cardId, asked.widen), ruledOnTheCard(bus, db, cardId, asked.dropped)]
  const isNew = (file: string): boolean => isNewFile(worktree, file)
  return { widened: [...existing.widened, ...missing.widened.filter(isNew)], outside: [...existing.outside, ...missing.outside], dropped: missing.widened.filter(file => !isNew(file)), admission: existing.admission ?? missing.admission }
}

export const stillAsks = (question: string, { widened, outside }: ConceptWidening): boolean => outside.some(file => question.includes(file)) || !asksOnlyAbout([question], widened)

function decidedOnTheCardSince(slices: LaunchSlices, cardId: number, stop: number): boolean {
  return slices.where({ from: stop + 1 }).slice(DECISION_RECORDED, ['scope']).some(decided => Array.isArray(decided.fields.scope) && decided.fields.scope.includes(cardId))
}

export function holdsOfTheLaunch(bus: LaunchReads, db: DatabaseSync): HoldReads {
  const reads = bus.cardReads(db)
  return { ...reads, closedWaitsOfCard: cardReadsOf(db, reads).closedWaitsOfCard, pathsOutsideTheBody: (cardId, text) => pathsOutsideTheBody(db, cardId, text) }
}

function questionStillOpen(bus: LaunchReads, db: DatabaseSync, slices: LaunchSlices, cardId: number, stop: number): boolean {
  if (decidedOnTheCardSince(slices, cardId, stop))
    return false
  const closed = new Set(cardReadsOf(db, bus.cardReads(db)).closedWaitsOfCard(cardId).map(wait => wait.id))
  const openedSince = slices.where({ from: stop + 1 }).where({ card: cardId }).slice(OWNER_WAIT_OPENED, ['id'])
  return openedSince.some(opened => !closed.has(String(opened.fields.id)))
}

export function heldSessionStop(bus: LaunchReads, db: DatabaseSync, cardId: number): HeldSessionStop | null {
  const slices = bus.slicesOf(db)
  const latest = slices.where({ card: cardId }).slice(CARD_STOPPED, ['code', 'paths', 'reason'], 'last')[0]
  const stopCode = stopCodeOf(latest?.fields.code)
  if (latest === undefined || stopCode === null)
    return null
  const named = strings(latest.fields.paths)
  if (stopCode === OUTSIDE_TOUCHES) {
    const uncovered = pathsStillOutsideOn(holdsOfTheLaunch(bus, db), cardId, latest.id, named)
    const { outside } = ruledOnTheCard(bus, db, cardId, uncovered)
    const ownersMatter = uncovered.length > 0 && latest.fields.reason === QUESTION_OWNER && questionStillOpen(bus, db, slices, cardId, latest.id)
    return outside.length === 0 && !ownersMatter ? null : { code: stopCode, stop: latest.id, paths: outside.length === 0 ? uncovered : outside }
  }
  return questionStillOpen(bus, db, slices, cardId, latest.id) ? { code: stopCode, stop: latest.id, paths: named } : null
}

export type LatestSessionStart = Pick<BusEventRow, 'id' | 'ts' | 'dedupe_key' | 'payload'> & { card_id: number, state: string }

export function latestSessionStarts(bus: LaunchReads, db: DatabaseSync, held: (state: string, start: BusEventRow) => boolean): LatestSessionStart[] {
  const states = cardReadsOf(db, bus.cardReads(db)).cardsWithAState()
  return bus.lastPer(db, bus.BY_CARD, { types: [CARD_STARTED, CARD_CONTINUED], withCard: true }).flatMap((start) => {
    const state = states.get(start.card_id!)
    return state !== undefined && held(state, start) ? [{ id: start.id, card_id: start.card_id!, ts: start.ts, dedupe_key: start.dedupe_key, payload: start.payload, state }] : []
  }).sort((a, b) => a.card_id - b.card_id)
}

export function commandRanSince(bus: LaunchReads, db: DatabaseSync, cardId: number, command: string, since?: number): boolean {
  const ofTheCard = bus.slicesOf(db).where({ card: cardId })
  return ofTheCard.where({ from: (since ?? ofTheCard.slice(CARD_STARTED, ['session'], 'last')[0]?.id ?? 0) + 1 }).slice(COMMAND_EXECUTED, ['command']).some(ran => ran.fields.command === command)
}

export function stopsWithCode(bus: LaunchReads, db: DatabaseSync, cardId: number, code: string): number {
  return bus.slicesOf(db).where({ card: cardId }).slice(CARD_STOPPED, ['code']).filter(stop => stop.fields.code === code).length
}

export function heldStopLine(cardId: number, held: HeldSessionStop): string {
  const why = held.code === OUTSIDE_TOUCHES ? `its touches still miss ${held.paths.join(', ')}, so it waits for intake to widen them, or for a decision bound to the card or the owner's word closing its wait that no widening is needed` : 'the question it stopped on is still open, so it waits for the decision or the owner wait to close'
  return `${held.code}: card #${cardId} is not launched again since stop ${held.stop}: ${why}`
}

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

export interface LaunchCandidate { cardId: number, generation: string, continueIn?: string }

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

const runs = (life: CardLife): boolean => life.started && !life.closed && !endedByClosedPullRequest(life)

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

type CardHolder = Holder<ShiftTask, Priority>

function generationOf(row: Pick<LifeRow, 'dedupe_key'>, payload: Record<string, unknown>): string {
  return typeof payload.admission === 'string' && payload.admission !== '' ? payload.admission : row.dedupe_key
}

export function launchGenerationOf(bus: LaunchReads, db: DatabaseSync, cardId: number): string | null {
  const admitted = bus.events(db, { types: [CARD_ADMITTED], card: cardId, newestFirst: true, limit: 1 })[0]
  return admitted === undefined ? null : generationOf(admitted, admitted.data ?? {})
}

const contourOf = (payload: Record<string, unknown>): Contour => payload.contour === 'ladder' ? 'ladder' : 'cheap'
const dependsOf = (payload: Record<string, unknown>): number[] => Array.isArray(payload.depends) ? payload.depends.map(prOf).filter(each => each !== null) : []

function admittedAtOf(bus: LaunchReads, db: DatabaseSync, row: LifeRow, payload: Record<string, unknown>): { at: number, legacyLine: boolean } {
  if (typeof payload.admission !== 'string')
    return { at: row.id, legacyLine: false }
  const source = bus.events(db, { keys: [payload.admission], legacy: true })[0]
  return { at: source?.id ?? row.id, legacyLine: source !== undefined }
}

interface CardLivesFold { liveDecisions: string, lives: Map<number, CardLife> }

function advanceCardLives(bus: LaunchReads, db: DatabaseSync, state: CardLivesFold, after: number, through: number): void {
  const live = inForceDecisions(db).filter(decision => namesQueueLive(decision.text, 'launch')).map(decision => decision.decisionId)
  const refold = live.join(',') !== state.liveDecisions
  if (refold)
    Object.assign(state, { liveDecisions: live.join(','), lives: new Map() })
  foldCardLives(bus, db, state.lives, refold ? 0 : after, through, at => live.length > 0 && live.every(decisionId => decisionRecordedAfter(db, decisionId, at)))
}

function foldCardLives(bus: LaunchReads, db: DatabaseSync, lives: Map<number, CardLife>, after: number, through: number, beforeLive: (at: number) => boolean): void {
  for (const row of cardLifeRows(bus, db, after, through)) {
    const life = lives.get(row.card_id)
    if (row.type === CARD_ADMITTED) {
      const payload = objectOrEmpty(row.payload)
      const running = life !== undefined && runs(life)
      const admitted = admittedAtOf(bus, db, row, payload)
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

const FOLDS_OF_THE_PORT = new WeakMap<LaunchReads, CursorFoldOf<CardLivesFold>>()

export function cardLivesFold(bus: LaunchReads): CursorFoldOf<CardLivesFold> {
  const known = FOLDS_OF_THE_PORT.get(bus)
  if (known !== undefined)
    return known
  const fold = new bus.CursorFold<CardLivesFold>({ start: () => ({ liveDecisions: '', lives: new Map() }), advance: (db, state, after, through) => advanceCardLives(bus, db, state, after, through) })
  FOLDS_OF_THE_PORT.set(bus, fold)
  return fold
}

export function cardLives(bus: LaunchReads, db: DatabaseSync): Map<number, CardLife> {
  return new Map([...cardLivesFold(bus).of(db).lives].map(([cardId, life]) => [cardId, { ...life, depends: [...life.depends], closedUnmergedByPr: new Map(life.closedUnmergedByPr), diff: life.diff === null ? null : [...life.diff] }]))
}

function cardSet(bus: LaunchReads, db: DatabaseSync, read: CardRead): Set<number> {
  return new Set(read(bus, db))
}

function answersOfASession(bus: LaunchReads, db: DatabaseSync): Set<number> {
  return new Set(bus.events(db, { types: [CARD_ANSWERED], withCard: true }).filter(row => typeof row.data?.session === 'string').map(row => row.id))
}

function settledCards(bus: LaunchReads, db: DatabaseSync, merged: Set<number>): Settled {
  const lastOf = (types: readonly string[], legacy: boolean): Map<number, number> => new Map(bus.lastPer(db, bus.BY_CARD, { types: [...types], withCard: true, legacy }).map(row => [row.card_id!, row.id]))
  const projectedQueuedSince = cardReadsOf(db, bus.cardReads(db)).stateEventsOfCardsIn([QUEUED_CARD])
  return settledOf({ merged: new Set([...merged, ...cardSet(bus, db, LEGACY_MERGED_CARDS)]), latestStartOrClose: lastOf(['path'], true), latestMove: lastOf(CARD_MOVES, false), projectedQueuedSince, answeredInASession: answersOfASession(bus, db) })
}

function fallCounts(bus: LaunchReads, db: DatabaseSync): Map<number, number> {
  const falls = new Map<number, number>()
  for (const fall of bus.events(db, { types: [CARD_FELL, LEGACY_FALL], withCard: true, legacy: bus.EITHER_JOURNAL }).filter(row => row.type === (row.legacy ? LEGACY_FALL : CARD_FELL)))
    falls.set(fall.card_id!, (falls.get(fall.card_id!) ?? 0) + 1)
  return falls
}

function reviewDue(life: CardLife, settled: Settled): boolean {
  return life.contour === 'ladder' && life.started && !life.closed && life.freeRow !== null && !settled.merged.has(life.cardId)
}

export function launchableCard(bus: LaunchReads, db: DatabaseSync, cardId: number): LaunchableCard | null {
  const life = cardLives(bus, db).get(cardId)
  if (life === undefined || life.windowsToWork || (fallCounts(bus, db).get(cardId) ?? 0) >= FALLS_BEFORE_CUT || cardSet(bus, db, NO_LONGER_CANDIDATES).has(cardId))
    return null
  const settled = settledCards(bus, db, cardSet(bus, db, MERGED_CARDS))
  return isQueued(life, settled) || reviewDue(life, settled) ? { lane: life.lane, contour: life.contour } : null
}

function standingTrees(bus: LaunchReads, db: DatabaseSync, treeLive: TreeReader): Map<number, string> {
  const started = bus.events(db, { types: [CARD_STARTED], withCard: true }).flatMap(row => typeof row.data?.worktree === 'string' ? [[row.card_id!, row.data.worktree] as const] : [])
  return new Map(started.filter(([, worktree]) => treeLive(worktree)))
}

function cardsBeatingLive(bus: LaunchReads, db: DatabaseSync, nowMs: number): Set<number> {
  return new Set(bus.lastPer(db, bus.BY_CARD, { types: [SESSION_HEARTBEAT], withCard: true }).filter(row => beatsLive(row.ts, nowMs)).map(row => row.card_id!))
}

function heldOutside(life: CardLife, openPrs: Set<number>, trees: Map<number, string>, beating: Set<number>): boolean {
  return openPrs.has(life.cardId) || (life.contour === 'cheap' && trees.has(life.cardId) && beating.has(life.cardId))
}

function continuedTree(life: CardLife, trees: Map<number, string>): { continueIn?: string } {
  const tree = life.contour === 'cheap' ? trees.get(life.cardId) : undefined
  return tree === undefined ? {} : { continueIn: tree }
}

export type OverlapCatch = (cardId: number, generation: string) => void

export interface LaunchCatch {
  (cardId: number, generation: string): void
  skipped: (cardId: number, reason: string) => void
  stamp: { ts: string, actor: string }
}

function lastPerCard(slices: LaunchSlices, type: typeof CARD_ADMITTED | typeof CARD_DROPPED): Map<number, number> {
  return new Map(slices.slice(type, [], 'last-per-card').map(row => [row.card!, row.id]))
}

export function droppedCards(bus: LaunchReads, db: DatabaseSync): Set<number> {
  const slices = bus.slicesOf(db).where({ card: 'any' })
  const admitted = lastPerCard(slices, CARD_ADMITTED)
  return new Set([...[...lastPerCard(slices, CARD_DROPPED)].filter(([cardId, drop]) => drop > (admitted.get(cardId) ?? 0)).map(([cardId]) => cardId), ...bus.archivedInState(db, 'dropped').filter(cardId => !admitted.has(cardId))])
}

function withAssignedLanes(bus: LaunchReads, db: DatabaseSync, lives: Map<number, CardLife>): Map<number, CardLife> {
  for (const life of lives.values())
    life.lane = bus.currentLane(db, life.cardId) ?? life.lane
  return lives
}

interface Holds {
  verdict: OverlapVerdict<CardHolder>
  busy: CardHolder[]
  heldByStalls: Map<string, CardHolder[]>
  launching: ReadonlySet<number>
}

function launchHeldByItsQuestion(bus: LaunchReads, db: DatabaseSync, cardId: number, beating: ReadonlySet<number>): boolean {
  return !beating.has(cardId) && heldSessionStop(bus, db, cardId) !== null
}

function holdsOf(bus: LaunchReads, db: DatabaseSync, lives: ReadonlyMap<number, CardLife>, merged: ReadonlySet<number>, openPrs: ReadonlySet<number>, beating: ReadonlySet<number>, shared: readonly string[]): Holds {
  const archived = cardSet(bus, db, ARCHIVED_CARDS)
  const launching = new Set([...cardSet(bus, db, OPEN_LAUNCHES)].filter(cardId => !archived.has(cardId)))
  const ended = cardSet(bus, db, ENDED_CARDS)
  const stalled = new Set(stalledCards(bus, db).map(stall => stall.cardId))
  const waitingOnOwner = ownerMergeHolders(bus, db)
  const holds: Omit<Holds, 'verdict'> = { busy: [], heldByStalls: new Map(), launching }
  const [holders, launches]: [CardHolder[], [CardLife, CardHolder][]] = [[], []]
  for (const life of [...lives.values()].filter(each => !archived.has(each.cardId))) {
    const running = runs(life) && !merged.has(life.cardId) && !ended.has(life.cardId)
    const launchHolds = launching.has(life.cardId) && !launchHeldByItsQuestion(bus, db, life.cardId, beating)
    const holding = running || launchHolds || openPrs.has(life.cardId)
    const isStalled = life.lane !== null && stalled.has(life.cardId)
    if (!holding && !isStalled)
      continue
    const cardHeld = cardHoldOn(holdsOfTheLaunch(bus, db), life.cardId) !== null
    const sessionless = !launchHolds && !beating.has(life.cardId)
    if (cardHeld && sessionless && openPrs.has(life.cardId))
      continue
    const { task, holdsLane } = pullRequestHold(life.task, openPrs.has(life.cardId), life.diff, sessionless)
    const holder = holderOf(life, task, waitingOnOwner.has(life.cardId) || cardHeld, sessionless ? dependsReach(life.cardId, lives) : undefined)
    if (isStalled)
      holds.heldByStalls.set(life.lane!, [...(holds.heldByStalls.get(life.lane!) ?? []), holder])
    else if (life.lane !== null && holdsLane)
      holds.busy.push(holder)
    if (launchHolds && !running && !openPrs.has(life.cardId))
      launches.push([life, holder])
    else if (holding)
      holders.push(holder)
  }
  const verdict = new OverlapVerdict(holders, (holder, claimant) => HOLDS.holdsAgainst(holder, claimant), shared, withoutDerived)
  const order = startOrder([...lives.values()])
  launches.sort(([a], [b]) => order(a, b)).forEach(([life, holder]) => verdict.claim(life, holder))
  return { ...holds, verdict }
}

export type StartableHold
  = OverlapHold
    | { kind: 'lane', cardId: number, lane: string }
    | { kind: 'slots' }
    | { kind: 'launching' }
    | { kind: 'unfolded' }
    | { kind: 'window' }
    | { kind: 'unclear', field: string }
    | { kind: 'none' }
    | ({ kind: 'machine' } & MachineHold)
    | { kind: 'lane-outside', lane: string, lanes: number }
    | { kind: 'depends', depends: number }
    | { kind: 'dropped-depends', dropped: number }
    | { kind: 'outside-touches', stop: number, paths: string[] }

export type MachineReader = Pick<MachineSessions, 'free' | 'held' | 'waiting'>
export const freeMachineSlots = (): number => machineSessions(isAlive).free()

export const UNEXPLAINED_HOLD = 'no holder found: it can start and has not, and the scheduler names no reason'

export function holdReason(hold: StartableHold): string {
  switch (hold.kind) {
    case 'machine':
      return machineHoldLine(hold)
    case 'lane-outside':
      return `${hold.lane} is outside the ${hold.lanes} lanes this repository runs; the card starts once it is moved into a lane within that count or the count grows`
    case 'open-pr':
      return `overlap with open PR #${hold.pr} on ${hold.path}`
    case 'session':
      return `overlap with the session of #${hold.cardId} on ${hold.path}`
    case 'lane':
      return `#${hold.cardId} at the head of ${hold.lane}`
    case 'slots':
      return 'every session slot of the machine is taken'
    case 'launching':
      return 'its launch is queued and waits for the launch node to take it'
    case 'unfolded':
      return 'its admitted body is not folded into the bus yet'
    case 'window':
      return `who: ${WINDOW_WHO}, so the shift does not take it; the window starts it or hands it to the shift`
    case 'unclear':
      return `who: ${WINDOW_WHO}, held by its unclear field: ${hold.field}`
    case 'none':
      return UNEXPLAINED_HOLD
    case 'depends':
      return `its dependency #${hold.depends} is not merged yet`
    case 'dropped-depends':
      return `its dependency #${hold.dropped} is dropped, so it never launches until its depends are amended or it is dropped`
    case 'outside-touches':
      return `${outsideTouchesReason(hold.stop, hold.paths)}; it starts once intake widens its touches, or a decision bound to the card or the owner's word closing its wait says no widening is needed`
  }
}

export const unexplainedStall = (line: string): boolean => line.endsWith(UNEXPLAINED_HOLD)

export interface StartableCard { cardId: number, admittedTs: string, hold: StartableHold }

function openPrNumbers(db: DatabaseSync): Map<number, number> {
  return new Map(openCardPrs(db).reverse().map(row => [row.card_id!, row.pr]))
}

function outsideTheLanes(lane: string | null, lanes: number): boolean {
  const number = lane === null ? null : chainLaneNumber(lane)
  return number !== null && number > lanes
}

function machineHoldOf(machine: MachineReader, waiter: MachineClaimant | null = null): StartableHold | null {
  const held = machine.held(waiter)
  return held === null ? null : { kind: 'machine', ...held }
}

function windowHold(life: CardLife): StartableHold {
  const field = unclearField(life.task)
  return field === null ? { kind: 'window' } : { kind: 'unclear', field }
}

function residualHold(life: CardLife, holds: Holds, machine: MachineReader): StartableHold {
  if (holds.launching.has(life.cardId))
    return { kind: 'launching' }
  return machineHoldOf(machine) ?? (machine.free() <= 0 ? { kind: 'slots' } : { kind: 'none' })
}

function stoppedOutsideTouches(bus: LaunchReads, db: DatabaseSync, cardId: number): StartableHold | null {
  const held = heldSessionStop(bus, db, cardId)
  return held?.code === OUTSIDE_TOUCHES ? { kind: 'outside-touches', stop: held.stop, paths: held.paths } : null
}

function holdOf(bus: LaunchReads, db: DatabaseSync, life: CardLife, holds: Holds, openPrs: ReadonlyMap<number, number>, shared: readonly string[], lanes: number, machine: MachineReader): StartableHold {
  if (life.windowsToWork)
    return windowHold(life)
  const stopped = stoppedOutsideTouches(bus, db, life.cardId)
  if (stopped !== null)
    return stopped
  const overlap = holds.verdict.on(life)
  if (overlap !== null)
    return overlapHold(overlap, openPrs)
  return (START_PICK.startsFirst(life.priority) ? null : laneHold(life, lanes, holds.busy, holds.heldByStalls, shared)) ?? residualHold(life, holds, machine)
}

function laneHold(life: CardLife, lanes: number, busy: readonly CardHolder[], heldByStalls: ReadonlyMap<string, CardHolder[]>, shared: readonly string[]): StartableHold | null {
  if (life.lane === null)
    return null
  if (outsideTheLanes(life.lane, lanes))
    return { kind: 'lane-outside', lane: life.lane, lanes }
  const stalling = (heldByStalls.get(life.lane) ?? []).find(holder => HOLDS.holdsAgainst(holder, life) && heldByStall(life, [holder], shared))
  const keeping = stalling ?? busy.find(holder => holder.lane === life.lane && holder.cardId !== life.cardId && HOLDS.holdsAgainst(holder, life))
  return keeping === undefined ? null : { kind: 'lane', cardId: keeping.cardId, lane: life.lane }
}

export interface HeldExit { cardId: number, startKey: string, session: string, exited: string }

export function waitHeldAtTheExit(bus: LaunchReads, db: DatabaseSync, ts: string, actor: string, exit: HeldExit): boolean {
  const hold = cardHoldOn(holdsOfTheLaunch(bus, db), exit.cardId)
  if (hold === null)
    return false
  const detail = `${exit.exited}; ${hold}, so no session continues from it until the hold is released`
  bus.appendEvent(db, { ts, type: CARD_WAITING, actor, cardId: exit.cardId, pr: null, head: null, dedupeKey: `${CARD_WAITING}:${HELD_AT_THE_EXIT}:${exit.startKey}`, payload: { reason: HELD_AT_THE_EXIT, session: exit.session, detail }, legacy: false })
  return true
}

export function startHold(bus: LaunchReads, db: DatabaseSync, cardId: number, lanes: number, machine: MachineReader, nowMs: number = Date.now(), shared: readonly string[] = sharedAppendFiles()): StartableHold | null {
  const lives = withAssignedLanes(bus, db, cardLives(bus, db))
  const [life, merged] = [lives.get(cardId), cardSet(bus, db, MERGED_CARDS)]
  if (life !== undefined && !START_PICK.startsFirst(life.priority) && outsideTheLanes(life.lane, lanes) && isQueued(life, settledCards(bus, db, merged)))
    return { kind: 'lane-outside', lane: life.lane!, lanes }
  const overlap = holdsOf(bus, db, lives, merged, cardSet(bus, db, OPEN_PR_CARDS), cardsBeatingLive(bus, db, nowMs), shared).verdict.of(cardId)
  return overlap === null ? machineHoldOf(machine) : overlapHold(overlap, openPrNumbers(db))
}

export const dependencyReadings = (bus: LaunchReads, db: DatabaseSync): DependencyReadings => coreDependencyReadings(db, { pullRequests: prs.all, archivedInState: bus.archivedInState, journal: bus.legacyHistory })

interface QueuedView {
  queued: CardLife[]
  unsatisfied: ReturnType<typeof unsatisfiedDependencies>
  holds: Holds
  prNumbers: Map<number, number>
}

function queuedView(bus: LaunchReads, db: DatabaseSync, treeLive: TreeReader, nowMs: number, shared: readonly string[], withWindowCards = false): QueuedView {
  const lives = withAssignedLanes(bus, db, cardLives(bus, db))
  const merged = cardSet(bus, db, MERGED_CARDS)
  const settled = settledCards(bus, db, merged)
  const openPrs = cardSet(bus, db, OPEN_PR_CARDS)
  const trees = standingTrees(bus, db, treeLive)
  const beating = cardsBeatingLive(bus, db, nowMs)
  const noLongerCandidates = cardSet(bus, db, NO_LONGER_CANDIDATES)
  const falls = fallCounts(bus, db)
  const queued = [...lives.values()].filter(releaseScopeOf(db, lives)).filter(life => !noLongerCandidates.has(life.cardId) && (withWindowCards || !life.windowsToWork) && (falls.get(life.cardId) ?? 0) < FALLS_BEFORE_CUT && isQueued(life, settled) && !heldOutside(life, openPrs, trees, beating) && cardHoldOn(holdsOfTheLaunch(bus, db), life.cardId) === null)
  return { queued, unsatisfied: unsatisfiedDependencies(bus, db, dependencyReadings(bus, db)), holds: holdsOf(bus, db, lives, merged, openPrs, beating, shared), prNumbers: openPrNumbers(db) }
}

export function startableCards(bus: LaunchReads, db: DatabaseSync, treeLive: TreeReader = existsSync, now: () => number = Date.now, shared: readonly string[] = sharedAppendFiles(), lanes: () => number = repositoryLanes(process.cwd()), machine: MachineReader = machineSessions(isAlive)): StartableCard[] {
  const view = queuedView(bus, db, treeLive, now(), shared, true)
  return view.queued
    .filter(life => view.unsatisfied(life.depends).length === 0)
    .map(life => ({ cardId: life.cardId, admittedTs: life.admittedTs, hold: startableHold(bus, db, life, view, shared, lanes(), machine) }))
}

function startableHold(bus: LaunchReads, db: DatabaseSync, life: CardLife, view: QueuedView, shared: readonly string[], lanes: number, machine: MachineReader): StartableHold {
  const hold = holdOf(bus, db, life, view.holds, view.prNumbers, shared, lanes, machine)
  return hold.kind === 'none' && bodyNotFoldedYet(bus, db, life.cardId) ? { kind: 'unfolded' } : hold
}

export interface LaneHeadHold { lane: string, cardId: number, hold: StartableHold }

function dependencyHold(life: CardLife, dropped: ReadonlySet<number>, unsatisfied: QueuedView['unsatisfied']): StartableHold | null {
  const droppedParent = life.depends.find(parent => dropped.has(parent))
  if (droppedParent !== undefined)
    return { kind: 'dropped-depends', dropped: droppedParent }
  const open = unsatisfied(life.depends)[0]
  return open === undefined ? null : { kind: 'depends', depends: open }
}

export function laneHeadHolds(bus: LaunchReads, db: DatabaseSync, treeLive: TreeReader = existsSync, now: () => number = Date.now, shared: readonly string[] = sharedAppendFiles(), lanes: () => number = repositoryLanes(process.cwd()), machine: MachineReader = machineSessions(isAlive)): LaneHeadHold[] {
  const [view, dropped, laneLimit] = [queuedView(bus, db, treeLive, now(), shared), droppedCards(bus, db), lanes()]
  const laned = view.queued.filter(life => life.lane !== null)
  const [order, release] = [startOrder(laned), releaseRankOf(db, laned.map(life => life.cardId))]
  const queue = laned.sort((a, b) => release(a.cardId) - release(b.cardId) || order(a, b)).map(life => ({ life, hold: dependencyHold(life, dropped, view.unsatisfied) ?? holdOf(bus, db, life, view.holds, view.prNumbers, shared, laneLimit, machine) }))
  return [...new Set(queue.map(each => each.life.lane!))].map((lane) => {
    const earliest = queue.filter(each => each.life.lane === lane && release(each.life.cardId) === release(queue.find(first => first.life.lane === lane)!.life.cardId))
    const head = earliest.find(each => each.hold.kind === 'none') ?? earliest[0]!
    return { lane, cardId: head.life.cardId, hold: head.hold }
  })
}

interface RecordedLaneHold {
  id: number
  card: unknown
  hold: unknown
  reason: unknown
}

function recordedLaneHolds(bus: LaunchReads, db: DatabaseSync): Map<string, RecordedLaneHold> {
  const latest = new Map<string, RecordedLaneHold>()
  for (const held of bus.slicesOf(db).slice(LANE_HELD, ['lane', 'card', 'hold', 'reason'])) {
    if (typeof held.fields.lane === 'string')
      latest.set(held.fields.lane, { id: held.id, card: held.fields.card ?? null, hold: held.fields.hold ?? null, reason: held.fields.reason ?? null })
  }
  return latest
}

function sameLaneHold(recorded: RecordedLaneHold | undefined, head: LaneHeadHold | undefined): boolean {
  if (recorded === undefined || head === undefined)
    return head === undefined && (recorded === undefined || recorded.card === null)
  return recorded.card === head.cardId && recorded.hold === head.hold.kind && (head.hold.kind === 'machine' || recorded.reason === holdReason(head.hold))
}

export function recordLaneHolds(bus: LaunchReads, db: DatabaseSync, heads: readonly LaneHeadHold[], stamp: LaunchCatch['stamp']): void {
  const recorded = recordedLaneHolds(bus, db)
  const current = new Map(heads.map(head => [head.lane, head]))
  for (const lane of new Set([...recorded.keys(), ...current.keys()])) {
    const [before, head] = [recorded.get(lane), current.get(lane)]
    if (sameLaneHold(before, head))
      continue
    const payload = head === undefined ? { lane, card: null, hold: null, reason: null } : { lane, card: head.cardId, hold: head.hold.kind, reason: holdReason(head.hold) }
    bus.appendEvent(db, { ts: stamp.ts, type: LANE_HELD, actor: stamp.actor, cardId: head?.cardId ?? null, pr: null, head: null, dedupeKey: `${LANE_HELD}:${lane}:${before?.id ?? 0}`, payload, legacy: false })
  }
}

export interface QuestionReleasedOverlap {
  cardId: number
  stopped: number
  path: string
  waits: string[]
}

function openWaitsOf(bus: LaunchReads, db: DatabaseSync, cardId: number): string[] {
  return cardReadsOf(db, bus.cardReads(db)).openOwnerWaits().filter(wait => wait.card === cardId).map(wait => wait.id)
}

export function questionReleasedOverlaps(bus: LaunchReads, db: DatabaseSync, nowMs: number, shared: readonly string[] = sharedAppendFiles()): QuestionReleasedOverlap[] {
  const lives = cardLives(bus, db)
  const beating = cardsBeatingLive(bus, db, nowMs)
  const settled = settledCards(bus, db, cardSet(bus, db, MERGED_CARDS))
  const released = [...cardSet(bus, db, OPEN_LAUNCHES)].filter(cardId => launchHeldByItsQuestion(bus, db, cardId, beating)).flatMap(cardId => lives.get(cardId) ?? [])
  return released.flatMap(stopped => [...lives.values()]
    .filter(life => life.cardId !== stopped.cardId && isQueued(life, settled))
    .flatMap(life => [overlapPath(life.task, stopped.task, shared, withoutDerived)].filter(path => path !== null).map(path => ({ cardId: life.cardId, stopped: stopped.cardId, path, waits: openWaitsOf(bus, db, stopped.cardId) }))))
}

export function questionReleasedLine(overlap: QuestionReleasedOverlap): string {
  const question = overlap.waits.length === 0 ? 'its question' : `its question ${overlap.waits.join(', ')}`
  return `#${overlap.cardId} overlaps #${overlap.stopped} on ${overlap.path}: #${overlap.stopped} waits on ${question} with no live session, so its queued launch holds none of its touches`
}

export interface PlannedStall extends StartableCard {
  minutes: number
}

const minutesSince = (ts: string, nowMs: number): number => Math.floor((nowMs - Date.parse(ts)) / MINUTE_MS)
const showsAtOnce = (hold: StartableHold): boolean => hold.kind === 'machine' || hold.kind === 'lane-outside'

function startableStalls(bus: LaunchReads, db: DatabaseSync, nowMs: number, treeLive: TreeReader, shared: readonly string[], lanes: () => number, machine: MachineReader): PlannedStall[] {
  return startableCards(bus, db, treeLive, () => nowMs, shared, lanes, machine)
    .map(card => ({ ...card, minutes: minutesSince(card.admittedTs, nowMs) }))
    .filter(card => card.minutes >= PLANNED_STALL_MINUTES || showsAtOnce(card.hold))
}

function heldSessions(db: DatabaseSync, nowMs: number, machine: MachineReader): PlannedStall[] {
  return machine.waiting(busNameOfDb(db)).flatMap((waiter) => {
    const hold = machineHoldOf(machine, waiter)
    return hold === null ? [] : [{ cardId: waiter.cardId, admittedTs: waiter.since, hold, minutes: minutesSince(waiter.since, nowMs) }]
  })
}

export function plannedStalls(bus: LaunchReads, db: DatabaseSync, nowMs: number, treeLive: TreeReader = existsSync, shared: readonly string[] = sharedAppendFiles(), lanes: () => number = repositoryLanes(process.cwd()), machine: MachineReader = machineSessions(isAlive)): PlannedStall[] {
  return [...startableStalls(bus, db, nowMs, treeLive, shared, lanes, machine), ...heldSessions(db, nowMs, machine)]
}

function logSkips(db: DatabaseSync, onSkip: LaunchCatch['skipped'], verdict: OverlapVerdict<CardHolder>, lives: ReadonlyMap<number, CardLife>, launching: ReadonlySet<number>, stalls: readonly StartableCard[], heldThisTick: ReadonlyMap<number, StartableHold>): void {
  for (const card of stalls) {
    const overlap = card.hold.kind === 'window' || card.hold.kind === 'unclear' ? null : verdict.on(lives.get(card.cardId)!)
    const hold = overlap === null ? heldThisTick.get(card.cardId) ?? card.hold : overlapHold(overlap, openPrNumbers(db))
    if (hold.kind !== 'slots' || launching.has(card.cardId))
      onSkip(card.cardId, holdReason(hold))
  }
}

export function launchCandidates(bus: LaunchReads, db: DatabaseSync, treeLive: TreeReader = existsSync, now: () => number = Date.now, onOverlap: OverlapCatch | LaunchCatch = () => {}, shared: readonly string[] = sharedAppendFiles(), lanes: () => number = repositoryLanes(process.cwd()), machine: MachineReader = machineSessions(isAlive), thermal: LaunchHost['thermal'] = UNREAD_THERMAL): LaunchCandidate[] {
  const lives = withAssignedLanes(bus, db, cardLives(bus, db))
  const inScope = releaseScopeOf(db, lives)
  const laneLimit = lanes()
  let free = thermalFree(machine.free(), thermal.level())
  const merged = cardSet(bus, db, MERGED_CARDS)
  const settled = settledCards(bus, db, merged)
  const unsatisfied = unsatisfiedDependencies(bus, db, dependencyReadings(bus, db))
  const launching = cardSet(bus, db, OPEN_LAUNCHES)
  const openPrs = cardSet(bus, db, OPEN_PR_CARDS)
  const trees = standingTrees(bus, db, treeLive)
  const beating = cardsBeatingLive(bus, db, now())
  const noLongerCandidates = cardSet(bus, db, NO_LONGER_CANDIDATES)
  const falls = fallCounts(bus, db)
  const { verdict, busy: busyCards, heldByStalls } = holdsOf(bus, db, lives, merged, openPrs, beating, shared)
  const busy = [...busyCards]
  const chosen: LaunchCandidate[] = []
  const heldThisTick = new Map<number, StartableHold>()
  const open = [...lives.values()].filter(life => !noLongerCandidates.has(life.cardId))
  if ('stamp' in onOverlap)
    waitOnNeverMergingDependencies(bus, db, open.filter(life => isQueued(life, settled)), { dropped: droppedCards(bus, db), unsatisfied }, onOverlap.stamp)
  for (const life of START_PICK.firstToStart(open.sort(startOrder(open)))) {
    if (life.windowsToWork || (falls.get(life.cardId) ?? 0) >= FALLS_BEFORE_CUT || cardHoldOn(holdsOfTheLaunch(bus, db), life.cardId) !== null)
      continue
    if (reviewDue(life, settled)) {
      if (!launching.has(life.cardId) && free > 0) {
        free -= 1
        chosen.push({ cardId: life.cardId, generation: `${life.generation}:ghost-${life.freeRow}` })
      }
      continue
    }
    if (launching.has(life.cardId)) {
      if (verdict.of(life.cardId) !== null)
        onOverlap(life.cardId, life.generation)
      continue
    }
    if (!inScope(life) || !isQueued(life, settled) || unsatisfied(life.depends).length > 0 || heldOutside(life, openPrs, trees, beating))
      continue
    const held = (START_PICK.startsFirst(life.priority) ? null : laneHold(life, laneLimit, busy, heldByStalls, shared)) ?? stoppedOutsideTouches(bus, db, life.cardId)
    if (held !== null) {
      heldThisTick.set(life.cardId, held)
      continue
    }
    if (bodyNotFoldedYet(bus, db, life.cardId))
      continue
    const started = holderOf(life, life.task, false)
    if (verdict.claim(life, free > 0 ? started : null) !== null) {
      onOverlap(life.cardId, life.generation)
      continue
    }
    if (free <= 0) {
      heldThisTick.set(life.cardId, { kind: 'slots' })
      continue
    }
    free -= 1
    busy.push(started)
    chosen.push({ cardId: life.cardId, generation: generationQueuedBy(bus, db, life.generation, settled, life.cardId), ...continuedTree(life, trees) })
  }
  if ('skipped' in onOverlap)
    logSkips(db, onOverlap.skipped, verdict, lives, launching, startableStalls(bus, db, now(), treeLive, shared, lanes, machine).filter(card => !chosen.some(each => each.cardId === card.cardId)), heldThisTick)
  if ('stamp' in onOverlap) {
    const starting = new Set(chosen.map(candidate => candidate.cardId))
    recordLaneHolds(bus, db, laneHeadHolds(bus, db, treeLive, now, shared, lanes, machine).filter(head => !starting.has(head.cardId)), onOverlap.stamp)
  }
  return chosen
}

export function launchTasks(bus: LaunchReads, db: DatabaseSync, onOverlap?: OverlapCatch, host?: LaunchHost): QueuedLaunch[] {
  return launchCandidates(bus, db, undefined, undefined, onOverlap, undefined, host?.lanes, host?.machine, host?.thermal).map(({ cardId, generation }) => ({ queue: 'launch', cardId, generation }))
}

export const launchLeaseOrder = (bus: LaunchReads, db: DatabaseSync, lives = cardLives(bus, db)): { onePerCard: boolean, firstCards: number[] } => ({ onePerCard: false, firstCards: START_PICK.firstLeases([...cardSet(bus, db, OPEN_LAUNCHES)], cardId => lives.get(cardId)?.priority ?? null) })

export function launchSource(bus: LaunchReads): { queue: 'launch', enqueue: (db: DatabaseSync) => QueuedLaunch[] } {
  return { queue: 'launch', enqueue: db => launchTasks(bus, db) }
}
