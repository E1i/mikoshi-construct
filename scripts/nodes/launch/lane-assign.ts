import type { DatabaseSync } from 'node:sqlite'
import type { ParkedTask, Priority } from '../../../src/card/parking.js'
import type { ShiftTask } from '../../../src/card/task-file.js'
import type { OverlapDeclarations } from '../../core/order/overlap.js'
import type { LaunchCatch, MachineReader, StartableHold } from './launch-candidates.js'
import type { LaneAssignment, LaunchReads } from './launch-executor.js'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { parseParkingFile, PRIORITIES, WINDOW_WHO } from '../../../src/card/parking.js'
import { ATTACH_RECORD_FILE } from '../../../src/commands/attach/record.js'
import { DEFAULT_LANES, isLaneCount, MANIFEST_FILE } from '../../../src/manifest.js'
import { DEFERRED_CARD, RUNNING_CARD, unsatisfiedDependencies } from '../../core/card-automaton.js'
import { cardBodyText } from '../../core/card-bodies.js'
import { ownerHoldGroundOn } from '../../core/card-hold.js'
import { cardReadsOf } from '../../core/card-reads.js'
import { BOARD_ALARM, CARD_ADMITTED, CARD_DEFERRED, CARD_DROPPED, CARD_MOVED, LANE_ASSIGNED, LANE_OVERLAP, OPEN_PLAN, POLICY_DENIED, PR_OBSERVED } from '../../core/events.js'
import { effectivePaths, orderDeclarationsAt } from '../../core/order/overlap.js'
import { plans, releases } from '../../core/plan-readings.js'
import * as prs from '../../core/pr-readings.js'
import { processGit } from '../../ports/git.js'
import { prOf } from '../../ports/identifier-shapes.js'
import { mayPrecede, outsideThePlan, releaseAfter } from './holders.js'
import { cardLives, dependencyReadings, droppedCards, freeMachineSlots, holdReason, holdsOfTheLaunch, laneHeadHolds, startableCards } from './launch-candidates.js'
import { taskConflicts } from './overlap.js'
import { launchReads, releaseScopeOf } from './release-scope.js'
import { sharedAppendFiles } from './shared-files.js'

export type { LaunchReads } from './launch-executor.js'

export const DEFAULT_LANE_COUNT = DEFAULT_LANES
export const LANE_COUNT_FIELD = 'lanes'

const CHAIN_LANE = /^lane-(\d+)$/

const ENDED_STATES = ['merged', 'closed', 'dropped']

const NOT_STARTED_STATES = [null, 'queued']

export const STALLED = 'stalled'

export const OWNER_MERGE = 'owner_merge'

const MOVING_TASK_STATES: readonly string[] = ['queued', 'leased']
const MERGE_NEED = 'merge'

type CardPr = prs.PrRow & { card_id: number }

function openCardPrs(db: DatabaseSync): CardPr[] {
  return prs.all(db).filter((row): row is CardPr => row.state === 'open' && row.card_id !== null)
}

const GREEN_CI = 'green'

function greenOnHead(bus: LaunchReads, db: DatabaseSync, row: CardPr): boolean {
  return row.head !== null && bus.latest(db, { types: [PR_OBSERVED], pr: row.pr, head: row.head })?.data?.ci === GREEN_CI
}

function stalledPrs(bus: LaunchReads, db: DatabaseSync): StalledPr[] {
  const tasks = bus.allTasks(db)
  const moving = new Set(tasks.filter(task => MOVING_TASK_STATES.includes(task.state)).map(task => task.card_id))
  const ownerMerges = cardReadsOf(db, bus.cardReads(db)).openWaitPrsOf(MERGE_NEED)
  const withdrawnMerge = (row: CardPr): boolean => tasks.some(task => task.queue === MERGE_NEED && task.state === 'withdrawn' && task.pr === row.pr && row.head !== null && task.head === row.head)
  const waitsOnOwner = (row: CardPr): boolean => ownerMerges.has(row.pr) && greenOnHead(bus, db, row)
  return openCardPrs(db).filter(row => !moving.has(row.card_id) && (waitsOnOwner(row) || withdrawnMerge(row))).sort((a, b) => a.card_id - b.card_id).map(row => ({ card_id: row.card_id, pr: row.pr, head: row.head }))
}

export type LaneReason = 'chain' | 'kept' | 'free' | 'least-loaded' | 'moved' | 'reflowed'

export interface LaneCard {
  cardId: number
  depends: readonly number[]
  task: ShiftTask | null
  deferred?: boolean
  priority?: Priority | null
  started?: boolean
  planned?: boolean
  held?: boolean
}

export interface LiveLane extends LaneCard {
  lane: string
}

export interface LaneChoice {
  lane: string
  reason: LaneReason
  after: number[]
}

export function chainLaneName(number: number): string {
  return `lane-${number}`
}

export function chainLaneNumber(lane: string): number | null {
  const number = CHAIN_LANE.exec(lane)?.[1]
  return number === undefined ? null : Number(number)
}

const LANE_COUNT_RECORDS = [MANIFEST_FILE, ATTACH_RECORD_FILE]

function recordedLaneCount(file: string): number | null {
  if (!existsSync(file))
    return null
  try {
    const value = (JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown> | null)?.[LANE_COUNT_FIELD]
    return isLaneCount(value) ? value : null
  }
  catch {
    return null
  }
}

export function laneCount(root: string): number {
  for (const record of LANE_COUNT_RECORDS) {
    const count = recordedLaneCount(path.join(root, record))
    if (count !== null)
      return count
  }
  return DEFAULT_LANE_COUNT
}

export function mainCheckoutOf(cwd: string): string {
  try {
    return path.dirname(processGit.read(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir']).trim())
  }
  catch {
    return cwd
  }
}

export function repositoryLanes(cwd: string): () => number {
  const root = mainCheckoutOf(cwd)
  return () => laneCount(root)
}

export interface Stall {
  cardId: number
  pr: number
  head: string | null
  cause: string
  detail: string
}

interface StalledPr { card_id: number, pr: number, head: string | null }

function denialOf(bus: LaunchReads, db: DatabaseSync, row: StalledPr): Pick<Stall, 'cause' | 'detail'> {
  const denial = bus.events(db, { card: row.card_id, pr: row.pr, types: [POLICY_DENIED], newestFirst: true }).find(denied => denied.head === row.head && denied.data?.command === MERGE_NEED)
  const payload = denial?.data ?? {}
  const cause = payload.rule ?? payload.reason
  return {
    cause: typeof cause === 'string' ? cause : OWNER_MERGE,
    detail: typeof payload.detail === 'string' ? payload.detail : `PR #${row.pr} waits for the owner to merge it`,
  }
}

export function stalledCards(bus: LaunchReads, db: DatabaseSync): Stall[] {
  return stalledPrs(bus, db).map(row => ({ cardId: row.card_id, pr: row.pr, head: row.head, ...denialOf(bus, db, row) }))
}

export function raiseStallAlarms(bus: LaunchReads, db: DatabaseSync, stalls: readonly Stall[], ts: string, actor: string): number {
  return stalls.filter(stall => bus.appendEvent(db, { ts, type: BOARD_ALARM, actor, cardId: stall.cardId, pr: stall.pr, head: stall.head, dedupeKey: `${BOARD_ALARM}:${STALLED}:${stall.cardId}:${stall.pr}:${stall.head}:${stall.cause}`, payload: { reason: STALLED, cause: stall.cause, detail: `card #${stall.cardId} cannot move by itself: ${stall.detail}` }, legacy: false })).length
}

export function heldByStall(card: LaneCard, holders: readonly LaneCard[], shared: readonly string[] = []): boolean {
  return holders.some(holder => card.task === null || holder.task === null || chainedTo(card, holder, shared))
}

const REBUILT_ON_REBASE = new Set(['package.json', 'pnpm-lock.yaml'])

const launchDeclarations = new Map<string, OverlapDeclarations>()

function declarationsAt(root: string): OverlapDeclarations {
  const known = launchDeclarations.get(root)
  if (known !== undefined)
    return known
  const read = orderDeclarationsAt(root)
  launchDeclarations.set(root, read)
  return read
}

const CONTRACT_FILE = /^contract\/[^/]+\.json$/

export function withoutDerived(task: ShiftTask): ShiftTask {
  return { ...task, touches: effectivePaths(task.touches.filter(entry => !CONTRACT_FILE.test(entry)), declarationsAt(process.cwd())) }
}

function laneTouches(task: ShiftTask): ShiftTask {
  return withoutDerived({ ...task, touches: task.touches.filter(entry => !REBUILT_ON_REBASE.has(path.posix.basename(entry))) })
}

function overlaps(a: ShiftTask | null, b: ShiftTask | null, shared: readonly string[]): boolean {
  return a !== null && b !== null && taskConflicts([laneTouches(a), laneTouches(b)], shared).length > 0
}

function dependsOnDeferred(card: LaneCard, other: LaneCard): boolean {
  return other.deferred === true && card.depends.includes(other.cardId)
}

function chainedTo(card: LaneCard, other: LaneCard, shared: readonly string[]): boolean {
  if (card.deferred === true || other.deferred === true)
    return dependsOnDeferred(card, other) || dependsOnDeferred(other, card)
  const bindsThePlan = !(card.planned === true && outsideThePlan(other)) && !(other.planned === true && outsideThePlan(card))
  return card.depends.includes(other.cardId) || other.depends.includes(card.cardId) || (bindsThePlan && overlaps(card.task, other.task, shared))
}

function byNumber(a: string, b: string): number {
  return (chainLaneNumber(a) ?? Number.MAX_SAFE_INTEGER) - (chainLaneNumber(b) ?? Number.MAX_SAFE_INTEGER)
}

function withinCount(lane: string, count: number): boolean {
  const number = chainLaneNumber(lane)
  return number !== null && number <= count
}

function laneNumbers(count: number): number[] {
  return Array.from({ length: count }, (_, index) => index + 1)
}

type Precedes = (first: LaneCard, then: LaneCard) => boolean

function releaseOrder(cards: readonly LaneCard[]): Precedes {
  const ordered = cards.map(card => ({ cardId: card.cardId, depends: card.depends, priority: card.priority ?? null }))
  const dependents = dependentsOf(ordered)
  const blocked = new Map(ordered.map(card => [card.cardId, blockedBy(card.cardId, dependents)]))
  const ownRanks = new Map(ordered.map(card => [card.cardId, priorityRank(card.priority)]))
  const rankOf = (cardId: number): number => Math.min(ownRanks.get(cardId) ?? PRIORITIES.length, ...[...blocked.get(cardId) ?? []].map(each => ownRanks.get(each) ?? PRIORITIES.length))
  const before = (first: LaneCard, then: LaneCard): boolean => (blocked.get(first.cardId)?.has(then.cardId) ?? false) || rankOf(first.cardId) < rankOf(then.cardId)
  return (first, then) => then.started !== true && before(first, then) && !before(then, first)
}

export function releaseRankOf(db: DatabaseSync, cardIds: readonly number[]): (cardId: number) => number {
  const of = new Map(cardIds.map(cardId => [cardId, releases.ofCard(db, cardId)]))
  const named = [...new Set([...of.values()].filter(release => release !== null))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
  return cardId => named.includes(of.get(cardId) ?? '') ? named.indexOf(of.get(cardId)!) : named.length
}

function chainChoice(card: LaneCard, chained: readonly LiveLane[], current: string | null, precedes: Precedes): LaneChoice {
  const lanes = [...new Set(chained.map(other => other.lane))].sort(byNumber)
  const lane = current !== null && lanes.includes(current) ? current : lanes[0]!
  return { lane, reason: 'chain', after: chained.filter(other => other.lane === lane && !precedes(card, other)).map(other => other.cardId) }
}

function binding(card: LaneCard, chained: readonly LiveLane[], others: readonly LiveLane[], shared: readonly string[]): LiveLane[] {
  const overlapping = chained.filter(other => overlaps(card.task, other.task, shared))
  if (overlapping.length > 0)
    return overlapping
  return chained.filter(other => others.every(each => each.lane !== other.lane || chainedTo(card, each, shared)))
}

function leastLoaded(load: ReadonlyMap<number, number>, numbers: readonly number[]): number {
  return numbers.reduce((best, number) => load.get(number)! < load.get(best)! ? number : best)
}

function lanesClearOfOwnerMerge(count: number, occupants: readonly LiveLane[], waitingOnOwner: ReadonlySet<number>): number[] {
  const held = new Set(occupants.filter(other => waitingOnOwner.has(other.cardId)).map(other => other.lane))
  return laneNumbers(count).filter(number => !held.has(chainLaneName(number)))
}

export function ownerMergeHolders(bus: LaunchReads, db: DatabaseSync): Set<number> {
  const ownerMerges = cardReadsOf(db, bus.cardReads(db)).openWaitPrsOf(MERGE_NEED)
  return new Set(openCardPrs(db).filter(row => ownerMerges.has(row.pr)).map(row => row.card_id))
}

export function chooseLane(card: LaneCard, live: readonly LiveLane[], count: number, current: string | null = null, occupying: readonly LiveLane[] = live, waitingOnOwner: ReadonlySet<number> = new Set(), shared: readonly string[] = [], ordered: readonly LaneCard[] = live): LaneChoice {
  const others = live.filter(other => other.cardId !== card.cardId && (other.deferred !== true || dependsOnDeferred(card, other)))
  const occupants = occupying.filter(other => other.cardId !== card.cardId && other.deferred !== true)
  const chained = others.filter(other => withinCount(other.lane, count) && mayPrecede(other, card) && chainedTo(card, other, shared))
  const bound = binding(card, chained, others, shared)
  const precedes = releaseOrder([card, ...ordered.filter(other => other.cardId !== card.cardId)])
  if (bound.length > 0)
    return chainChoice(card, bound, current, precedes)
  if (current !== null && withinCount(current, count))
    return { lane: current, reason: 'kept', after: [] }
  const load = new Map(laneNumbers(count).map(number => [number, occupants.filter(other => other.lane === chainLaneName(number)).length]))
  const free = laneNumbers(count).find(number => load.get(number) === 0)
  if (free !== undefined)
    return { lane: chainLaneName(free), reason: 'free', after: [] }
  if (chained.length > 0)
    return chainChoice(card, chained, current, precedes)
  const clear = lanesClearOfOwnerMerge(count, occupants, waitingOnOwner)
  const least = leastLoaded(load, clear.length > 0 ? clear : laneNumbers(count))
  return { lane: chainLaneName(least), reason: 'least-loaded', after: [] }
}

interface AdmissionRow { id: number, payload: string }

function parsed(payload: string): Record<string, unknown> {
  try {
    const value = JSON.parse(payload) as unknown
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
  }
  catch {
    return {}
  }
}

function parkedOf(cardId: number, payload: Record<string, unknown>): ParkedTask | null {
  if (typeof payload.text !== 'string')
    return null
  const card = parseParkingFile(`${cardId}.md`, payload.text)
  return card.kind === 'parked' ? card.parked : null
}

function dependsOf(payload: Record<string, unknown>): number[] {
  return Array.isArray(payload.depends) ? payload.depends.map(prOf).filter(each => each !== null) : []
}

function textAdmissions(bus: LaunchReads, db: DatabaseSync, cardId: number): AdmissionRow[] {
  return bus.events(db, { card: cardId, types: [CARD_ADMITTED], newestFirst: true }).filter(row => typeof row.data?.text === 'string').slice(0, 2).map(row => ({ id: row.id, payload: row.payload }))
}

function latestPayload(bus: LaunchReads, db: DatabaseSync, cardId: number): Record<string, unknown> {
  const latest = textAdmissions(bus, db, cardId)[0]
  return latest === undefined ? {} : parsed(latest.payload)
}

function laneCardFrom(cardId: number, payload: Record<string, unknown>): LaneCard {
  const parked = parkedOf(cardId, payload)
  return { cardId, depends: dependsOf(payload), task: parked?.task ?? null, priority: parked?.priority ?? null }
}

function laneCardOf(bus: LaunchReads, db: DatabaseSync, cardId: number): LaneCard {
  return { ...laneCardFrom(cardId, latestPayload(bus, db, cardId)), planned: plans.ofCard(db, cardId)?.state === OPEN_PLAN, held: ownerHoldGroundOn(holdsOfTheLaunch(bus, db), cardId) !== null }
}

type Size = ShiftTask['card']['size']

export interface SizedTask {
  card: { size: Size }
}

export interface OrderedCard {
  cardId: number
  depends: readonly number[]
  priority: Priority | null
  task?: SizedTask | null
}

const SIZE_WEIGHTS: Record<Size, number> = { XS: 1, S: 2, M: 3, L: 5 }

const UNSIZED_WEIGHT = SIZE_WEIGHTS.XS

function dependentsOf(cards: readonly OrderedCard[]): Map<number, number[]> {
  const dependents = new Map<number, number[]>()
  for (const card of cards) {
    for (const parent of card.depends)
      dependents.set(parent, [...(dependents.get(parent) ?? []), card.cardId])
  }
  return dependents
}

function blockedBy(cardId: number, dependents: ReadonlyMap<number, readonly number[]>): Set<number> {
  const seen = new Set<number>()
  const pending = [...(dependents.get(cardId) ?? [])]
  while (pending.length > 0) {
    const next = pending.pop()!
    if (next === cardId || seen.has(next))
      continue
    seen.add(next)
    pending.push(...(dependents.get(next) ?? []))
  }
  return seen
}

function priorityRank(priority: Priority | null): number {
  return priority === null ? PRIORITIES.length : PRIORITIES.indexOf(priority)
}

function weightOf(card: OrderedCard): number {
  const size = card.task?.card.size
  return size === undefined ? UNSIZED_WEIGHT : SIZE_WEIGHTS[size]
}

function chainBehind(cardId: number, dependents: ReadonlyMap<number, readonly number[]>, weights: ReadonlyMap<number, number>, onPath: Set<number>, memo: Map<number, number>): number {
  const known = memo.get(cardId)
  if (known !== undefined)
    return known
  onPath.add(cardId)
  const longest = Math.max(0, ...(dependents.get(cardId) ?? []).filter(next => !onPath.has(next)).map(next => weights.get(next)! + chainBehind(next, dependents, weights, onPath, memo)))
  onPath.delete(cardId)
  memo.set(cardId, longest)
  return longest
}

export function startOrder(cards: readonly OrderedCard[]): (a: OrderedCard, b: OrderedCard) => number {
  const dependents = dependentsOf(cards)
  const weights = new Map(cards.map(card => [card.cardId, weightOf(card)]))
  const ownRanks = new Map(cards.map(card => [card.cardId, priorityRank(card.priority)]))
  const blocked = new Map(cards.map(card => [card.cardId, [...blockedBy(card.cardId, dependents)]]))
  const ranks = new Map(cards.map(card => [card.cardId, Math.min(ownRanks.get(card.cardId)!, ...blocked.get(card.cardId)!.map(each => ownRanks.get(each)!))]))
  const chains = new Map(cards.map(card => [card.cardId, chainBehind(card.cardId, dependents, weights, new Set(), new Map())]))
  return (a, b) => ranks.get(a.cardId)! - ranks.get(b.cardId)! || chains.get(b.cardId)! - chains.get(a.cardId)! || blocked.get(b.cardId)!.length - blocked.get(a.cardId)!.length || a.cardId - b.cardId
}

interface AdmittedRow { card_id: number, admission: number, state: string | null }

function liveRows(bus: LaunchReads, db: DatabaseSync): AdmittedRow[] {
  const states = cardReadsOf(db, bus.cardReads(db)).cardsWithAState()
  const dropped = new Map(bus.lastPer(db, bus.BY_CARD, { types: [CARD_DROPPED], withCard: true }).map(row => [row.card_id!, row.id]))
  const inScope = releaseScopeOf(db, cardLives(bus, db))
  return bus.lastPer(db, bus.BY_CARD, { types: [CARD_ADMITTED], withCard: true })
    .filter(row => (dropped.get(row.card_id!) ?? 0) < row.id)
    .map(row => ({ card_id: row.card_id!, admission: row.id, state: states.get(row.card_id!) ?? null }))
    .sort((a, b) => a.card_id - b.card_id)
    .filter(row => row.state === null || !ENDED_STATES.includes(row.state))
    .filter(row => launchReads(inScope, { cardId: row.card_id, started: !notStarted(row) }))
}

function deferredRow(bus: LaunchReads, db: DatabaseSync, row: AdmittedRow): boolean {
  return notStarted(row) && parkedOf(row.card_id, latestPayload(bus, db, row.card_id))?.who === WINDOW_WHO
}

export function liveLanes(bus: LaunchReads, db: DatabaseSync): LiveLane[] {
  return liveRows(bus, db).flatMap((row) => {
    const lane = row.state === DEFERRED_CARD ? null : bus.currentLane(db, row.card_id)
    return lane === null ? [] : [{ ...laneCardOf(bus, db, row.card_id), lane, deferred: deferredRow(bus, db, row), started: !notStarted(row) }]
  })
}

export function cannotLaunch(bus: LaunchReads, db: DatabaseSync, cards: readonly LaneCard[] = liveRows(bus, db).map(row => laneCardOf(bus, db, row.card_id))): Set<number> {
  const dead = droppedCards(bus, db)
  let grown = true
  while (grown) {
    const reached = cards.filter(card => !dead.has(card.cardId) && card.depends.some(parent => dead.has(parent)))
    reached.forEach(card => dead.add(card.cardId))
    grown = reached.length > 0
  }
  return dead
}

function launchableLanes(bus: LaunchReads, db: DatabaseSync, dead: ReadonlySet<number> = cannotLaunch(bus, db)): LiveLane[] {
  return liveLanes(bus, db).filter(card => !dead.has(card.cardId))
}

function assign(bus: LaunchReads, db: DatabaseSync, cardId: number, admission: number, choice: LaneChoice, count: number, ts: string, actor: string): boolean {
  const previous = bus.latestAssignment(db, cardId)?.id ?? 0
  return bus.appendEvent(db, { ts, type: LANE_ASSIGNED, actor, cardId, pr: null, head: null, dedupeKey: `${LANE_ASSIGNED}:${admission}:${previous}`, payload: { ...choice, lanes: count, admission }, legacy: false })
}

function afterOf(assignment: LaneAssignment): number[] {
  const after = assignment.after === null ? [] : JSON.parse(assignment.after) as unknown
  return Array.isArray(after) ? after.filter(each => typeof each === 'number') : []
}

function notStarted(row: AdmittedRow): boolean {
  return NOT_STARTED_STATES.includes(row.state)
}

function chainedOnlyThroughEnded(bus: LaunchReads, db: DatabaseSync, row: AdmittedRow, rows: readonly AdmittedRow[], dead: ReadonlySet<number>): boolean {
  const assignment = bus.latestAssignment(db, row.card_id)
  if (!notStarted(row) || assignment === undefined || assignment.reason !== 'chain')
    return false
  const live = new Set(rows.map(each => each.card_id))
  const after = afterOf(assignment)
  return after.length > 0 && (after.every(parent => !live.has(parent)) || after.some(parent => dead.has(parent)))
}

function keptWhere(bus: LaunchReads, db: DatabaseSync, cardId: number, current: string | null, count: number): boolean {
  return current !== null && (withinCount(current, count) || bus.latestAssignment(db, cardId)?.reason === 'moved')
}

function releasedChoice(bus: LaunchReads, db: DatabaseSync, card: LaneCard, rows: readonly AdmittedRow[], count: number, shared: readonly string[], dead: ReadonlySet<number>, ordered: readonly LaneCard[]): LaneChoice {
  const started = new Set(rows.filter(row => !notStarted(row)).map(row => row.card_id))
  const live = launchableLanes(bus, db, dead)
  const binders = live.filter(other => started.has(other.cardId) || card.depends.includes(other.cardId))
  return chooseLane(card, binders, count, null, live, ownerMergeHolders(bus, db), shared, ordered)
}

export function assignMovedLane(bus: LaunchReads, db: DatabaseSync, cardId: number, lane: string, count: number, ts: string, actor: string): boolean {
  const admission = bus.latest(db, { card: cardId, types: [CARD_ADMITTED] })?.id ?? null
  return admission !== null && assign(bus, db, cardId, admission, { lane, reason: 'moved', after: [] }, count, ts, actor)
}

export function movedLaneOf(bus: LaunchReads, db: DatabaseSync, cardId: number): string | null {
  const move = bus.latest(db, { card: cardId, types: [CARD_MOVED] })
  const lane = move?.data?.lane
  const since = bus.latest(db, { card: cardId, types: [CARD_ADMITTED, CARD_DEFERRED] })?.id ?? 0
  return move !== undefined && move !== null && move.id > since && typeof lane === 'string' && CHAIN_LANE.test(lane) ? lane : null
}

function applyMoves(bus: LaunchReads, db: DatabaseSync, count: number, ts: string, actor: string): number {
  return liveRows(bus, db).filter(row => row.state !== DEFERRED_CARD).filter((row) => {
    const lane = movedLaneOf(bus, db, row.card_id)
    const assigned = bus.latestAssignment(db, row.card_id)
    return lane !== null && withinCount(lane, count) && (bus.currentLane(db, row.card_id) !== lane || assigned?.reason !== 'moved') && assignMovedLane(bus, db, row.card_id, lane, count, ts, actor)
  }).length
}

export function layOutLanes(bus: LaunchReads, db: DatabaseSync, count: number, ts: string, actor: string, shared: readonly string[]): number {
  let assigned = 0
  const rows = liveRows(bus, db)
  const dead = cannotLaunch(bus, db)
  const laneRows = rows.filter(each => each.state !== DEFERRED_CARD)
  const ordered = laneRows.filter(row => !dead.has(row.card_id)).map(row => laneCardOf(bus, db, row.card_id))
  for (const row of laneRows) {
    const current = bus.currentLane(db, row.card_id)
    const released = current !== null && chainedOnlyThroughEnded(bus, db, row, rows, dead)
    if (keptWhere(bus, db, row.card_id, current, count) && !released)
      continue
    const card = laneCardOf(bus, db, row.card_id)
    const live = launchableLanes(bus, db, dead)
    const choice = released ? releasedChoice(bus, db, card, rows, count, shared, dead, ordered) : chooseLane(card, live, count, null, live, ownerMergeHolders(bus, db), shared, ordered)
    if (assign(bus, db, row.card_id, Number(row.admission), choice, count, ts, actor))
      assigned += 1
  }
  return assigned + reflowLanes(bus, db, count, ts, actor, shared)
}

interface ReflowCard extends LiveLane, OrderedCard {
  task: ShiftTask | null
  priority: Priority | null
  admission: number
  waiting: boolean
}

function reflowCards(bus: LaunchReads, db: DatabaseSync, rows: readonly AdmittedRow[]): ReflowCard[] {
  const byCard = new Map(rows.map(row => [row.card_id, row]))
  return launchableLanes(bus, db).map((card) => {
    const row = byCard.get(card.cardId)!
    return { ...card, priority: card.priority ?? null, admission: Number(row.admission), waiting: notStarted(row) }
  })
}

function touchHolders(cards: readonly ReflowCard[], rows: readonly AdmittedRow[], openPrs: ReadonlySet<number>): ReflowCard[] {
  const running = new Set(rows.filter(row => row.state === RUNNING_CARD).map(row => row.card_id))
  return cards.filter(card => running.has(card.cardId) || openPrs.has(card.cardId))
}

function closure(seed: readonly ReflowCard[], candidates: readonly ReflowCard[], joins: (candidate: ReflowCard, member: ReflowCard) => boolean): ReflowCard[] {
  const closed = [...seed]
  for (let index = 0; index < closed.length; index += 1) {
    for (const candidate of candidates) {
      if (!closed.includes(candidate) && joins(candidate, closed[index]!))
        closed.push(candidate)
    }
  }
  return closed
}

function chainIn(card: ReflowCard, cards: readonly ReflowCard[], shared: readonly string[]): ReflowCard[] {
  return closure([card], cards.filter(other => other.lane === card.lane), (other, member) => chainedTo(member, other, shared))
}

function notReadyIn(chain: readonly ReflowCard[], cards: readonly ReflowCard[], holders: readonly ReflowCard[], shared: readonly string[]): ReflowCard[] {
  const members = new Set(chain.map(card => card.cardId))
  const live = new Set(cards.map(card => card.cardId))
  const waitsOutside = chain.filter(card => !card.waiting
    || card.task === null
    || holders.some(holder => holder.cardId === card.cardId || overlaps(card.task, holder.task, shared))
    || card.depends.some(parent => !members.has(parent) && live.has(parent)))
  return closure(waitsOutside, chain, (other, member) => other.depends.includes(member.cardId))
}

function staysWith(bus: LaunchReads, db: DatabaseSync, ready: readonly ReflowCard[], notReady: readonly ReflowCard[], shared: readonly string[]): ReflowCard[] {
  const anchored = ready.filter(card => bus.latestAssignment(db, card.cardId)?.reason === 'moved' || notReady.some(other => other.depends.includes(card.cardId)))
  return closure(anchored, ready, (other, member) => chainedTo(member, other, shared))
}

function movableParts(bus: LaunchReads, db: DatabaseSync, chain: readonly ReflowCard[], cards: readonly ReflowCard[], holders: readonly ReflowCard[], shared: readonly string[]): ReflowCard[][] {
  const notReady = notReadyIn(chain, cards, holders, shared)
  const ready = chain.filter(card => !notReady.includes(card))
  const staying = staysWith(bus, db, ready, notReady, shared)
  const parts: ReflowCard[][] = []
  const moving = ready.filter(card => !staying.includes(card))
  for (const card of [...moving].sort(startOrder(cards))) {
    if (!parts.some(part => part.includes(card)))
      parts.push(chainIn(card, moving, shared))
  }
  return parts.filter(part => part.some(member => member.deferred !== true) && cards.some(other => other.lane === part[0]!.lane && !part.includes(other) && other.deferred !== true))
}

function freeToLeaveItsLane(part: readonly ReflowCard[], cards: readonly ReflowCard[], shared: readonly string[]): boolean {
  const live = new Set(cards.map(card => card.cardId))
  const members = new Set(part.map(member => member.cardId))
  return part.every(member => member.depends.every(parent => !live.has(parent)))
    && !cards.some(other => other.lane === part[0]!.lane && other.depends.some(parent => members.has(parent)))
    && !cards.some(other => !other.waiting && part.some(member => overlaps(member.task, other.task, shared)))
}

function waitingIn(lane: string, cards: readonly ReflowCard[]): number {
  return cards.filter(card => card.lane === lane && card.waiting && card.deferred !== true).length
}

function roomierLane(part: readonly ReflowCard[], cards: readonly ReflowCard[], count: number, waitingOnOwner: ReadonlySet<number>, shared: readonly string[]): string | null {
  if (!freeToLeaveItsLane(part, cards, shared))
    return null
  const own = part[0]!.lane
  const occupants = cards.filter(card => card.deferred !== true)
  const open = lanesClearOfOwnerMerge(count, occupants, waitingOnOwner).filter((number) => {
    const lane = chainLaneName(number)
    return lane !== own && !occupants.some(other => other.lane === lane && part.some(member => overlaps(member.task, other.task, shared)))
  })
  if (open.length === 0)
    return null
  const load = new Map(open.map(number => [number, waitingIn(chainLaneName(number), cards)]))
  const least = leastLoaded(load, open)
  return waitingIn(own, cards) - load.get(least)! > part.length ? chainLaneName(least) : null
}

function reflowLanes(bus: LaunchReads, db: DatabaseSync, count: number, ts: string, actor: string, shared: readonly string[]): number {
  const rows = liveRows(bus, db)
  const cards = reflowCards(bus, db, rows)
  const occupied = new Set(cards.filter(card => card.deferred !== true).map(card => card.lane))
  const empty = laneNumbers(count).map(chainLaneName).filter(lane => !occupied.has(lane))
  const holders = touchHolders(cards, rows, new Set(openCardPrs(db).map(row => row.card_id)))
  const waitingOnOwner = ownerMergeHolders(bus, db)
  const seen = new Set<number>()
  let moved = 0
  for (const card of [...cards].sort(startOrder(cards))) {
    if (seen.has(card.cardId))
      continue
    const chain = chainIn(card, cards, shared)
    chain.forEach(member => seen.add(member.cardId))
    for (const part of movableParts(bus, db, chain, cards, holders, shared)) {
      const lane = empty.shift() ?? roomierLane(part, cards, count, waitingOnOwner, shared)
      if (lane === null)
        continue
      for (const member of part) {
        member.lane = lane
        if (assign(bus, db, member.cardId, member.admission, { lane, reason: 'reflowed', after: [] }, count, ts, actor))
          moved += 1
      }
    }
  }
  return moved
}

export class SkipLog {
  private readonly lastReason = new Map<number, string>()

  constructor(private readonly write: (line: string) => void) {}

  skipped(cardId: number, reason: string): void {
    if (this.lastReason.get(cardId) === reason)
      return
    this.lastReason.set(cardId, reason)
    this.write(`skip #${cardId}: ${reason}`)
  }
}

export const LAUNCH_LOG_PREFIX = '[bus:launch] '
const LAUNCH_SKIPS = new SkipLog(line => console.log(`${LAUNCH_LOG_PREFIX}${line}`))

export function laneOverlapRecorder(bus: LaunchReads, db: DatabaseSync, ts: string, actor: string): LaunchCatch {
  const recorder = (cardId: number, generation: string): void => {
    bus.appendEvent(db, { ts, type: LANE_OVERLAP, actor, cardId, pr: null, head: null, dedupeKey: `${LANE_OVERLAP}:${generation}`, payload: { lane: bus.currentLane(db, cardId), generation }, legacy: false })
  }
  return Object.assign(recorder, { skipped: (cardId: number, reason: string) => LAUNCH_SKIPS.skipped(cardId, reason), stamp: { ts, actor } })
}

function touchesOf(row: AdmissionRow | undefined, cardId: number): string[] | null {
  const task = row === undefined ? null : parkedOf(cardId, parsed(row.payload))?.task ?? null
  return task === null ? null : [...task.touches].sort()
}

export function touchesChanged(bus: LaunchReads, db: DatabaseSync, cardId: number): boolean {
  const [latest, previous] = textAdmissions(bus, db, cardId)
  return previous !== undefined && JSON.stringify(touchesOf(latest, cardId)) !== JSON.stringify(touchesOf(previous, cardId))
}

function chainedInLane(card: LaneCard, lane: string, live: readonly LiveLane[], shared: readonly string[]): boolean {
  return live.some(other => other.cardId !== card.cardId && other.lane === lane && chainedTo(card, other, shared))
}

function laneElsewhere(card: LaneCard, live: readonly LiveLane[], count: number, current: string, waitingOnOwner: ReadonlySet<number>, shared: readonly string[]): LaneChoice {
  const choice = chooseLane(card, live, count, null, live, waitingOnOwner, shared)
  if (choice.lane !== current)
    return choice
  const occupants = live.filter(other => other.cardId !== card.cardId && other.deferred !== true)
  const others = lanesClearOfOwnerMerge(count, occupants, waitingOnOwner).filter(number => chainLaneName(number) !== current)
  if (others.length === 0)
    return choice
  const load = new Map(others.map(number => [number, occupants.filter(other => other.lane === chainLaneName(number)).length]))
  return { lane: chainLaneName(leastLoaded(load, others)), reason: 'least-loaded', after: [] }
}

export function relayAmended(bus: LaunchReads, db: DatabaseSync, cardId: number, count: number, ts: string, actor: string, shared: readonly string[]): boolean {
  const current = bus.currentLane(db, cardId)
  const [latest, previous] = textAdmissions(bus, db, cardId)
  if (current === null || latest === undefined || previous === undefined || !touchesChanged(bus, db, cardId))
    return false
  const live = launchableLanes(bus, db)
  const card = laneCardOf(bus, db, cardId)
  const stays = chooseLane(card, live, count, current, live, ownerMergeHolders(bus, db), shared)
  const wasChained = chainedInLane(laneCardFrom(cardId, parsed(previous.payload)), current, live, shared)
  const unchained = stays.reason === 'kept' && wasChained && !chainedInLane(card, current, live, shared)
  const choice = unchained ? laneElsewhere(card, live, count, current, ownerMergeHolders(bus, db), shared) : stays
  return choice.lane !== current && assign(bus, db, cardId, Number(latest.id), choice, count, ts, actor)
}

function relayOne(bus: LaunchReads, db: DatabaseSync, row: AdmittedRow, stalled: ReadonlySet<number>, count: number, ts: string, actor: string, shared: readonly string[]): boolean {
  const current = bus.currentLane(db, row.card_id)
  if (!NOT_STARTED_STATES.includes(row.state) || movedLaneOf(bus, db, row.card_id) !== null)
    return false
  const card = laneCardOf(bus, db, row.card_id)
  const live = launchableLanes(bus, db)
  const holders = live.filter(other => other.lane === current && stalled.has(other.cardId))
  const moving = live.filter(other => !stalled.has(other.cardId))
  if (holders.length === 0 || heldByStall(card, holders, shared) || !moving.some(other => other.lane === current && other.cardId !== card.cardId))
    return false
  const choice = chooseLane(card, moving, count, null, moving, new Set(), shared)
  return choice.reason === 'free' && choice.lane !== current && assign(bus, db, row.card_id, Number(row.admission), choice, count, ts, actor)
}

export function relayBehindStalls(bus: LaunchReads, db: DatabaseSync, stalls: readonly Stall[], count: number, ts: string, actor: string, shared: readonly string[]): number {
  const stalled = new Set(stalls.map(stall => stall.cardId))
  return stalled.size === 0 ? 0 : liveRows(bus, db).filter(row => relayOne(bus, db, row, stalled, count, ts, actor, shared)).length
}

function rechainByRelease(bus: LaunchReads, db: DatabaseSync, count: number, ts: string, actor: string, shared: readonly string[]): number {
  const waiting = new Map(liveRows(bus, db).filter(notStarted).map(row => [row.card_id, Number(row.admission)]))
  const live = launchableLanes(bus, db)
  const precedes = releaseOrder(live)
  let rechained = 0
  for (const card of live.filter(each => waiting.has(each.cardId) && each.deferred !== true)) {
    const assignment = bus.latestAssignment(db, card.cardId)
    const after = assignment === undefined ? null : releaseAfter(card, afterOf(assignment), live, other => chainedTo(card, other, shared), precedes)
    if (assignment === undefined || after === null)
      continue
    const reason: LaneReason = assignment.reason === 'moved' ? 'moved' : 'chain'
    const choice = reason === 'chain' && after.length === 0 ? chooseLane(card, live, count, null, live, ownerMergeHolders(bus, db), shared) : { lane: card.lane, reason, after }
    if (assign(bus, db, card.cardId, waiting.get(card.cardId)!, choice, count, ts, actor))
      rechained += 1
  }
  return rechained
}

export const IDLE_SLOT = 'idle_slot'

const MACHINE_NAMES_NO_CARD: MachineReader = { free: () => 1, held: () => null, waiting: () => [] }

export function raiseIdleSlotAlarms(bus: LaunchReads, db: DatabaseSync, count: number, ts: string, actor: string, shared: readonly string[], free: () => number): number {
  const laidBefore = (cardId: number): boolean => (bus.latest(db, { card: cardId, types: [LANE_ASSIGNED] })?.ts ?? ts) < ts
  const planned = launchableLanes(bus, db).filter(card => card.planned === true && card.deferred !== true && laidBefore(card.cardId))
  if (planned.length === 0 || free() <= 0)
    return 0
  const startable = new Set(startableCards(bus, db, existsSync, () => Date.parse(ts), shared, () => count, MACHINE_NAMES_NO_CARD).filter(card => card.hold.kind === 'none').map(card => card.cardId))
  const admissions = new Map(liveRows(bus, db).map(row => [row.card_id, row.admission]))
  return planned.filter(card => startable.has(card.cardId) && bus.appendEvent(db, { ts, type: BOARD_ALARM, actor, cardId: card.cardId, pr: null, head: null, dedupeKey: `${BOARD_ALARM}:${IDLE_SLOT}:${card.cardId}:${admissions.get(card.cardId)}`, payload: { reason: IDLE_SLOT, detail: `card #${card.cardId} is planned in an open release, nothing holds its launch, and a launch slot is free, yet it has not started` }, legacy: false })).length
}

export function layLanes(bus: LaunchReads, db: DatabaseSync, count: number, ts: string, actor: string, amended: number | null = null, shared: readonly string[] = sharedAppendFiles(), free: () => number = freeMachineSlots): number {
  const moved = applyMoves(bus, db, count, ts, actor) + (amended !== null && relayAmended(bus, db, amended, count, ts, actor, shared) ? 1 : 0)
  const laid = moved + layOutLanes(bus, db, count, ts, actor, shared)
  const stalls = stalledCards(bus, db)
  raiseStallAlarms(bus, db, stalls, ts, actor)
  const relaid = relayBehindStalls(bus, db, stalls, count, ts, actor, shared) + rechainByRelease(bus, db, count, ts, actor, shared)
  raiseIdleSlotAlarms(bus, db, count, ts, actor, shared, free)
  return laid + relaid
}

export interface LaunchWait {
  card: number
  why: string
}

export type LaunchWaits = (cardId: number) => LaunchWait[]

function heldBy(hold: StartableHold): number | null {
  return hold.kind === 'open-pr' || hold.kind === 'session' || hold.kind === 'lane' ? hold.cardId : null
}

function launchHolds(bus: LaunchReads, db: DatabaseSync, repository: string): Map<number, LaunchWait> {
  const [shared, lanes] = [sharedAppendFiles(repository), repositoryLanes(repository)]
  const held = [...startableCards(bus, db, existsSync, Date.now, shared, lanes, MACHINE_NAMES_NO_CARD), ...laneHeadHolds(bus, db, existsSync, Date.now, shared, lanes, MACHINE_NAMES_NO_CARD)]
  return new Map(held.flatMap(({ cardId, hold }) => {
    const card = heldBy(hold)
    return card === null ? [] : [[cardId, { card, why: holdReason(hold) }] as const]
  }))
}

function bodyDependsOf(db: DatabaseSync, cardId: number): number[] {
  const body = cardBodyText(db, cardId)
  const parsed = body === null ? null : parseParkingFile(`${cardId}.md`, body)
  return parsed?.kind === 'parked' ? parsed.parked.task.card.depends : []
}

export function launchWaitsOf(bus: LaunchReads, db: DatabaseSync, repository: string = process.cwd()): LaunchWaits {
  const unsatisfied = unsatisfiedDependencies(bus, db, dependencyReadings(bus, db))
  let holds: Map<number, LaunchWait> | undefined
  return (cardId) => {
    if (unsatisfied([cardId]).length === 0)
      return []
    holds ??= launchHolds(bus, db, repository)
    const depends = unsatisfied(bodyDependsOf(db, cardId)).map(card => ({ card, why: `depends on #${card}` }))
    const hold = holds.get(cardId)
    return hold === undefined ? depends : [...depends, hold]
  }
}
