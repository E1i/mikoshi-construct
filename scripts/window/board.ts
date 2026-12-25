import type { DatabaseSync } from 'node:sqlite'
import type { Goal, GoalBusReads, OwnerWaitNeed } from '../../src/commands/board/goal.js'
import type { ByCard, CardBodyLane, CardBusEvent, CardBusEventsQuery, CardBusTask, CardReads, EitherJournal, OpenCardWait } from '../core/card-reads.js'
import type { ChainState } from '../core/chain.js'
import type { EventType, PayloadKey, WaitKind, WaitLifter } from '../core/events.js'
import type { PrRow } from '../core/pr-readings.js'
import type { ShardReads, WindowShard } from '../policy/shards.js'
import type { Judged } from '../supervisor/heartbeat.js'
import type { CardOverheadRow, LedgerRead, OverheadReading } from './card-overhead.js'
import type { CardGauges, WindowGauges } from './window-heartbeat.js'
import { isLaneName } from '../../src/card/grammar.js'
import { goalOf } from '../../src/commands/board/goal.js'
import { DROPPED_CARD, FALLEN_CARD, MERGED_CARD, QUEUED_CARD, STOPPED_CARD } from '../core/card-automaton.js'
import { stateEventsOfCardsIn } from '../core/card-reads.js'
import { chainOfCard, chainOfDir, WAITING } from '../core/chain.js'
import { CARD_ADMITTED, CARD_CLOSED, CARD_STARTED, CARD_STOPPED, CARD_WAITS, CHAIN_OBSERVED, CHAIN_RESTARTED, CUTOVER, MERGE_DONE, PR_CLOSED, PR_OBSERVED, PR_OPENED, REJECTED, RESTARTED, REVIEW_RECORDED, SHARD_DECIDED, TASK_COMPLETED, TASK_LEASED, WINDOW_HEARTBEAT } from '../core/events.js'
import { RESTART_MISSED } from '../core/inbox.js'
import { all as allPrs } from '../core/pr-readings.js'
import { replayDifferences } from '../core/report.js'
import { cardBodyReadsOf } from '../core/repositories/card-body-repository.js'
import { roleReadings } from '../core/roles.js'
import { cardContract } from '../intake/card-contract.js'
import { activeWindowShards } from '../policy/shards.js'
import { DayLedger, InFlightOverheads, overheadWarnings } from './card-overhead.js'
import { IN_FLIGHT_CARDS } from './watch.js'
import { cardGauges, WINDOW_GAUGE_FIELDS, windowGauges } from './window-heartbeat.js'

export const BOARD_FILE = 'board.html'
export const FRESH_MS = 10 * 60_000
export const NO_PROGRESS_MS = 30 * 60_000
export const PAST_THE_BUS_SHOWN_MS = 24 * 60 * 60_000
export const PROGRESS_EVENTS = [REVIEW_RECORDED, MERGE_DONE, PR_OPENED, 'pr.closed', CARD_STARTED, CARD_ADMITTED, CARD_CLOSED, TASK_COMPLETED] as const
export const MERGE_PAST_THE_BUS = 'merge past the bus'
export const SILENT_PROCESS = 'silent process'

export type Health = 'alive' | 'down' | 'unknown' | 'off'

export interface Watched {
  name: string
  actor: string | null
  queue: string | null
  pid: number | null
  wanted: boolean
}

type Projections = Parameters<typeof replayDifferences>[1]

export interface BoardPull {
  pr: number
  state: string | null
  head: string | null
}

export interface BoardLeaseOrder {
  onePerCard: boolean
  firstCards: readonly number[]
}

export type LeaseOrders = Partial<Record<string, BoardLeaseOrder>>

export interface BoardEventsQuery extends CardBusEventsQuery {
  head?: string
  withPr?: boolean
}

export interface BoardSliceWhere {
  card?: 'any'
  present?: readonly string[]
  limit?: number
}

export interface BoardSliceRow<K extends string> {
  card: number | null
  ts: string | null
  fields: { readonly [P in K]?: unknown }
}

export interface BoardSlices {
  where: (filter: BoardSliceWhere) => BoardSlices
  slice: <T extends EventType, K extends PayloadKey<T>>(type: T, fields: readonly K[], take: 'last' | 'last-per-card' | 'newest') => BoardSliceRow<K>[]
  current: (projections: readonly ('cards' | 'owner_waits')[], read: () => null) => { stale: { through: number } } | { stale: null, at: number }
}

export interface QueueInGrantOrder {
  queue: string
  waiting: readonly { taskKey: string, cardId: number }[]
}

export interface BoardReads extends GoalBusReads {
  db: DatabaseSync
  cards: CardReads<OwnerWaitNeed>
  slices: BoardSlices
  shardRows: Pick<ShardReads, 'unendedWindowShardRows'>
  eitherJournal: EitherJournal
  events: (query: BoardEventsQuery) => CardBusEvent[]
  latest: (query: BoardEventsQuery) => CardBusEvent | null
  lastPer: (key: ByCard | '$.dir', query: BoardEventsQuery) => CardBusEvent[]
  countOf: (query: BoardEventsQuery) => number
  latestTs: (query: BoardEventsQuery) => string | null
  lastTsPerActor: () => ReadonlyMap<string, string>
  stillSilent: () => Judged[]
  tasksInStates: (states: readonly string[]) => CardBusTask[]
  inGrantOrder: (pulls: readonly BoardPull[], orders: LeaseOrders) => QueueInGrantOrder[]
}

export interface BoardSources {
  bus: BoardReads
  now: Date
  watched: readonly Watched[]
  leaseOrders: LeaseOrders
  projections: Projections
  pulls: readonly BoardPull[]
}

export interface CardWait {
  card: number
  lane: string
  kind: WaitKind
  lifter: WaitLifter
  detail: string
  since: string
  deadline: string
  event: number
}

export interface WaitsReading {
  at: number
  waits: CardWait[]
}

export interface QueueCard {
  card: string
  lane: string
  reason: string
  wait: CardWait
}

export interface ComponentHealth {
  name: string
  health: Health
  lastSign: string | null
  why: string
}

export interface ExecutionRow {
  card: number
  pr: number | null
  stage: string
  since: string | null
  review: string | null
  markers: string[]
}

export interface ContractLink {
  link: string
  green: boolean
  fact: string
}

export interface LeasedTask {
  taskKey: string
  card: number
  holder: string | null
  leaseGen: number
  since: string | null
}

export interface TaskQueue {
  queue: string
  leased: LeasedTask[]
  waiting: { taskKey: string, card: number }[]
}

export interface Progress {
  last: string | null
  stalled: boolean
  cause: string | null
}

export interface ActiveShard extends WindowShard {
  leftMinutes: number
}

export interface ShardDecision {
  card: number
  shard: string
  wait: string
  answer: string
  ts: string
}

export interface Board {
  at: string
  goal: Goal | null
  ready: QueueCard[]
  waiting: QueueCard[]
  blocked: QueueCard[]
  waitsAt: number
  window: ComponentHealth
  shard: ActiveShard | null
  shardDecisions: ShardDecision[]
  execution: ExecutionRow[]
  health: ComponentHealth[]
  progress: Progress
  contract: ContractLink[]
  queues: TaskQueue[]
  gauges: CardGauges[]
  windowGauges: WindowGauges | null
}

const STAGE_WORKER: Record<string, string> = { 'review': 'review', 'awaiting merge': 'merge', 'fixes': 'answer' }

interface ChainRow {
  dir: string
  card_id: number
  state: ChainState
  since: string | null
  waiting_on: unknown[]
}

const SHOWN_SHARD_DECISIONS = 20

const BY_CARD: ByCard = 'card_id'

const LEASED = 'leased'

const ANSWER_QUEUE = 'answer'

const OPEN_PR = 'open'

const MERGED_PR = 'merged'

const AUTO_RULE = 'auto'

const CHAIN_STOPPED: ChainState = 'stopped'

const CHAINS_IN_WORK: readonly ChainState[] = ['running', 'fault']

const STANDING_STATES: readonly (string | null)[] = [null, QUEUED_CARD, FALLEN_CARD, STOPPED_CARD]

const MERGED_FLAGS: readonly unknown[] = [1, true]

const SHIFT_CARD = 'shift'

const FIRST_PRIORITY = 'p0'

function textOf(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value)
}

function earliest(stamps: readonly (string | null)[]): string | null {
  return stamps.filter(ts => ts !== null).sort()[0] ?? null
}

function newest(stamps: readonly (string | null)[]): string | null {
  return stamps.filter(ts => ts !== null).sort().at(-1) ?? null
}

function idsByCard(rows: readonly CardBusEvent[]): Map<number, CardBusEvent> {
  return new Map(rows.flatMap(row => row.card_id === null ? [] : [[row.card_id, row] as const]))
}

function statesOf(bus: BoardReads, cards: readonly number[]): (card: number) => string | null {
  const states = bus.cards.cardsAmong([...new Set(cards)])
  return card => states.get(card)?.state ?? null
}

function chainOf(bus: BoardReads, dir: string): ChainRow | null {
  const chain = chainOfDir(bus.db, dir)
  if (chain === undefined)
    return null
  const card = Number(chain.card_id)
  const observed = bus.events({ types: [CHAIN_OBSERVED], card, legacy: bus.eitherJournal }).filter(row => row.data?.dir === dir)
  const waitingOn = chain.state === WAITING ? [...observed].reverse().find(row => row.data?.state === WAITING)?.data?.waitingOn : undefined
  return { dir, card_id: card, state: chain.state, since: earliest(observed.map(row => row.ts)), waiting_on: Array.isArray(waitingOn) ? waitingOn : [] }
}

function allChains(bus: BoardReads): ChainRow[] {
  const observed = bus.lastPer('$.dir', { types: [CHAIN_OBSERVED, CHAIN_RESTARTED], legacy: bus.eitherJournal }).flatMap(row => typeof row.data?.dir === 'string' ? [row.data.dir] : [])
  const reads = bus.cards
  const cards = new Set([...reads.cardsWithTheirLines().map(card => card.id), ...reads.cardBodyLanes().map(body => body.card_id)])
  const ofCards = [...cards].flatMap(card => chainOfCard(bus.db, card)?.dir ?? [])
  return [...new Set([...observed, ...ofCards])].sort().flatMap(dir => chainOf(bus, dir) ?? [])
}

function undroppedChains(bus: BoardReads, chains: readonly ChainRow[]): ChainRow[] {
  const stateOf = statesOf(bus, chains.map(chain => chain.card_id))
  return chains.filter(chain => stateOf(chain.card_id) !== DROPPED_CARD)
}

function mergedSinceItsLastStart(bus: BoardReads, prs: readonly PrRow[]): (card: number) => boolean {
  const lastStart = idsByCard(bus.lastPer(BY_CARD, { types: [CARD_STARTED], withCard: true }))
  const merged = prs.filter(pr => pr.state === MERGED_PR && pr.card_id !== null)
  return card => merged.some(pr => pr.card_id === card && pr.event_id > (lastStart.get(card)?.id ?? 0))
}

function cardsInWork(bus: BoardReads, chains: readonly ChainRow[]): number[] {
  const lastClosed = idsByCard(bus.lastPer(BY_CARD, { types: [CARD_CLOSED], withCard: true, legacy: bus.eitherJournal }))
  const started = bus.lastPer(BY_CARD, { types: [CARD_STARTED], withCard: true })
    .filter(row => row.id > (lastClosed.get(row.card_id!)?.id ?? 0))
    .map(row => row.card_id!)
  const candidates = [...new Set([...chains.filter(chain => CHAINS_IN_WORK.includes(chain.state)).map(chain => chain.card_id), ...started])]
  const stateOf = statesOf(bus, candidates)
  const merged = mergedSinceItsLastStart(bus, allPrs(bus.db))
  return candidates.filter(card => stateOf(card) !== DROPPED_CARD && stateOf(card) !== MERGED_CARD && !merged(card)).sort((a, b) => a - b)
}

interface OpenPrRow {
  open: PrRow
  card: number
  since: string | null
  review: string | null
  stop: string | null
}

function observedSince(bus: BoardReads, pr: PrRow): string | null {
  if (pr.head === null || pr.ci === null)
    return null
  const seen = bus.events({ types: [PR_OBSERVED], pr: pr.pr, head: pr.head, legacy: bus.eitherJournal })
    .filter(row => row.data?.ci === pr.ci && (row.data.verdict_on_head ?? null) === pr.verdict_on_head)
  return earliest(seen.map(row => row.ts))
}

function lastReviewOf(bus: BoardReads, pr: PrRow): string | null {
  const recorded = bus.latest({ types: [REVIEW_RECORDED], pr: pr.pr })
  const verdict = textOf(recorded?.data?.verdict)
  const depth = textOf(recorded?.data?.depth)
  if (recorded === null || verdict === null || depth === null)
    return null
  return `${verdict} · ${depth}${recorded.head !== null && recorded.head === pr.head ? '' : ' (an earlier head)'}`
}

function standingStopLine(bus: BoardReads, card: number): string | null {
  const stop = bus.latest({ types: [CARD_STOPPED], card })
  const reason = textOf(stop?.data?.reason)
  if (reason === null)
    return null
  const detail = textOf(stop?.data?.detail)
  return `stopped ${reason}${detail === null ? '' : `: ${detail}`}`
}

function openPrRows(bus: BoardReads): OpenPrRow[] {
  const open = allPrs(bus.db).filter(pr => pr.state === OPEN_PR && pr.card_id !== null)
  const stateOf = statesOf(bus, open.map(pr => pr.card_id!))
  return open.map(pr => ({
    open: pr,
    card: pr.card_id!,
    since: observedSince(bus, pr),
    review: lastReviewOf(bus, pr),
    stop: stateOf(pr.card_id!) === STOPPED_CARD ? standingStopLine(bus, pr.card_id!) : null,
  }))
}

interface MergedPastTheBus {
  pr: number | null
  ts: string | null
  card_id: number | null
  commit_sha: string | null
}

function mergedPastTheBus(bus: BoardReads): MergedPastTheBus[] {
  const done = new Set(bus.events({ types: [MERGE_DONE], withPr: true, legacy: bus.eitherJournal }).map(row => row.pr))
  const closed = bus.events({ types: [PR_CLOSED] }).filter(row => MERGED_FLAGS.includes(row.data?.merged) && (row.pr === null || !done.has(row.pr)))
  return closed.sort((a, b) => (a.pr ?? Number.NEGATIVE_INFINITY) - (b.pr ?? Number.NEGATIVE_INFINITY)).map(row => ({
    pr: row.pr,
    ts: row.ts,
    card_id: row.card_id ?? (row.pr === null ? null : bus.latest({ pr: row.pr, withCard: true, legacy: bus.eitherJournal })?.card_id ?? null),
    commit_sha: textOf(row.data?.commit),
  }))
}

interface Ahead {
  lane: string
  card: number
  pr: number
  event: number
  since: string | null
}

function aheadInLanes(bus: BoardReads, bodies: readonly CardBodyLane[], prs: readonly PrRow[]): Ahead[] {
  const lanes = new Map(bodies.flatMap(body => body.lane === null ? [] : [[body.card_id, body.lane] as const]))
  const open = prs.filter(pr => pr.state === OPEN_PR && pr.card_id !== null && lanes.has(pr.card_id))
  const opened = new Map(bus.events({ ids: open.map(pr => pr.event_id), legacy: bus.eitherJournal }).map(row => [row.id, row.ts] as const))
  return open.filter(pr => opened.has(pr.event_id))
    .map(pr => ({ lane: lanes.get(pr.card_id!)!, card: pr.card_id!, pr: pr.pr, event: pr.event_id, since: opened.get(pr.event_id) ?? null }))
}

function firstOpenWaits(waits: readonly OpenCardWait[]): Map<number, OpenCardWait> {
  const first = new Map<number, OpenCardWait>()
  for (const wait of waits) {
    if (!first.has(wait.card))
      first.set(wait.card, wait)
  }
  return first
}

function unmetOf(body: CardBodyLane, stateOf: (card: number) => string | null): string | null {
  const unmet = body.depends.filter(dep => stateOf(Number(dep)) !== MERGED_CARD).map(dep => `#${String(dep)}`)
  return unmet.length === 0 ? null : unmet.join(', ')
}

function standingRows(bus: BoardReads): StandingRow[] {
  const reads = bus.cards
  const bodies = reads.cardBodyLanes()
  const prs = allPrs(bus.db)
  const stateOf = statesOf(bus, bodies.flatMap(body => [body.card_id, ...body.depends.map(Number)]))
  const live = new Set(allChains(bus).filter(chain => chain.state !== CHAIN_STOPPED).map(chain => chain.card_id))
  const merged = mergedSinceItsLastStart(bus, prs)
  const standing = bodies.filter(body => body.who === SHIFT_CARD && STANDING_STATES.includes(stateOf(body.card_id)) && !live.has(body.card_id) && !merged(body.card_id))
    .sort((a, b) => Number(a.priority !== FIRST_PRIORITY) - Number(b.priority !== FIRST_PRIORITY) || a.card_id - b.card_id)
  const stops = idsByCard(bus.lastPer(BY_CARD, { types: [CARD_STOPPED], withCard: true }))
  const lasts = idsByCard(bus.lastPer(BY_CARD, { withCard: true }))
  const owners = firstOpenWaits(reads.openCardWaits())
  const ahead = aheadInLanes(bus, bodies, prs)
  return standing.map((body) => {
    const stop = stops.get(body.card_id)
    const last = lasts.get(body.card_id)
    const owner = owners.get(body.card_id)
    const before = ahead.find(entry => entry.lane === body.lane && entry.card !== body.card_id)
    return {
      card_id: body.card_id,
      lane: body.lane,
      state: stateOf(body.card_id),
      unmet: unmetOf(body, stateOf),
      stop_id: stop?.id ?? null,
      stop_ts: stop?.ts ?? null,
      stop_reason: textOf(stop?.data?.reason),
      standing_id: last?.id ?? null,
      standing_ts: last?.ts ?? null,
      owner_id: owner?.id ?? null,
      owner_need: owner?.need ?? null,
      owner_since: owner?.since ?? null,
      owner_event: owner?.event_id ?? null,
      ahead_card: before?.card ?? null,
      ahead_pr: before?.pr ?? null,
      ahead_event: before?.event ?? null,
      ahead_since: before?.since ?? null,
    }
  })
}

interface LeasedRow {
  task_key: string
  card_id: number
  lease_gen: number
  actor: string | null
  ts: string | null
}

function leasedTasks(bus: BoardReads, queue: string): LeasedRow[] {
  const tasks = bus.tasksInStates([LEASED]).filter(task => task.queue === queue)
  const keyOf = (task: { task_key: string, lease_gen: number }): string => `${TASK_LEASED}:${task.task_key}:${task.lease_gen}`
  const leased = new Map(bus.events({ keys: tasks.map(keyOf), legacy: bus.eitherJournal }).map(row => [row.dedupe_key, row] as const))
  return tasks.map((task) => {
    const event = leased.get(keyOf(task))
    return { task_key: task.task_key, card_id: task.card_id, lease_gen: task.lease_gen, actor: event?.actor ?? null, ts: event?.ts ?? null }
  })
}

function ageMs(now: Date, ts: string | null): number {
  return ts === null ? Number.POSITIVE_INFINITY : now.getTime() - Date.parse(ts)
}

const WAIT_PROJECTIONS = ['cards', 'owner_waits'] as const

const WAIT_COLUMN: Record<WaitKind, keyof Pick<Board, 'ready' | 'waiting' | 'blocked'>> = { launch: 'ready', depends: 'waiting', lane: 'waiting', stopped: 'blocked', owner: 'blocked' }

const MINUTE_MS = 60_000

interface StandingRow {
  card_id: number
  lane: string | null
  state: string | null
  unmet: string | null
  stop_id: number | null
  stop_ts: string | null
  stop_reason: string | null
  standing_id: number | null
  standing_ts: string | null
  owner_id: string | null
  owner_need: string | null
  owner_since: string | null
  owner_event: number | null
  ahead_card: number | null
  ahead_pr: number | null
  ahead_event: number | null
  ahead_since: string | null
}

interface Opened {
  kind: WaitKind
  detail: string
  event: number
  since: string
}

function waitOf(card: number, lane: string, opened: Opened): CardWait {
  const term = CARD_WAITS[opened.kind]
  const deadline = new Date(Date.parse(opened.since) + term.deadlineMinutes * MINUTE_MS).toISOString()
  return { card, lane, kind: opened.kind, lifter: term.lifter, detail: opened.detail, since: opened.since, deadline, event: opened.event }
}

function openedWait(row: StandingRow, now: Date): Opened {
  if (row.owner_id !== null && row.owner_since !== null)
    return { kind: 'owner', detail: `${row.owner_id} ${row.owner_need ?? ''}`.trim(), event: Number(row.owner_event ?? 0), since: row.owner_since }
  if (row.state === STOPPED_CARD && row.stop_id !== null && row.stop_ts !== null)
    return { kind: 'stopped', detail: row.stop_reason ?? 'fault', event: Number(row.stop_id), since: row.stop_ts }
  const standing = { event: Number(row.standing_id ?? 0), since: row.standing_ts ?? now.toISOString() }
  if (row.state === STOPPED_CARD)
    return { kind: 'stopped', detail: 'fault', ...standing }
  if (row.unmet !== null)
    return { kind: 'depends', detail: `${row.unmet} not merged`, ...standing }
  if (row.ahead_card !== null && row.ahead_since !== null)
    return { kind: 'lane', detail: `behind #${row.ahead_card} PR #${row.ahead_pr}`, event: Number(row.ahead_event ?? 0), since: row.ahead_since }
  return { kind: 'launch', detail: 'startable', ...standing }
}

function copyEventOf(bus: BoardReads): number {
  const reading = bus.slices.current(WAIT_PROJECTIONS, () => null)
  return reading.stale === null ? reading.at : reading.stale.through
}

export function cardWaits(bus: BoardReads, now: Date): WaitsReading {
  const at = copyEventOf(bus)
  const rows = standingRows(bus).filter(row => row.lane !== null && isLaneName(row.lane))
  return { at, waits: rows.map(row => waitOf(Number(row.card_id), row.lane!, openedWait(row, now))) }
}

export function readAtLine(at: number): string {
  return `read at event ${at}`
}

export function waitText(wait: CardWait): string {
  return `${wait.kind} ${wait.detail}, the ${wait.lifter} lifts it by ${wait.deadline}`
}

function projectedQueue(bus: BoardReads, now: Date): Pick<Board, 'ready' | 'waiting' | 'blocked' | 'waitsAt'> {
  const reading = cardWaits(bus, now)
  const queue: Pick<Board, 'ready' | 'waiting' | 'blocked' | 'waitsAt'> = { ready: [], waiting: [], blocked: [], waitsAt: reading.at }
  for (const wait of reading.waits)
    queue[WAIT_COLUMN[wait.kind]].push({ card: String(wait.card), lane: wait.lane, reason: waitText(wait), wait })
  return queue
}

function lastSignOf(signs: ReadonlyMap<string, string>, actor: string | null): string | null {
  if (actor === null)
    return null
  const matching = [...signs].filter(([name]) => actor.endsWith(':') ? name.startsWith(actor) : name === actor).map(([, ts]) => ts)
  return matching.length === 0 ? null : matching.sort().at(-1)!
}

function liveLease(bus: BoardReads, queue: string | null, now: Date): boolean {
  const at = now.toISOString()
  return queue !== null && bus.tasksInStates([LEASED]).some(task => task.queue === queue && task.lease_until !== null && task.lease_until > at)
}

function componentHealth(bus: BoardReads, signs: ReadonlyMap<string, string>, now: Date, watched: Watched): ComponentHealth {
  const lastSign = lastSignOf(signs, watched.actor)
  if (watched.pid === null)
    return { name: watched.name, health: watched.wanted ? 'down' : 'off', lastSign, why: watched.wanted ? 'switched on, no process' : 'switched off' }
  if (ageMs(now, lastSign) <= FRESH_MS)
    return { name: watched.name, health: 'alive', lastSign, why: `pid ${watched.pid}, a fresh event` }
  if (liveLease(bus, watched.queue, now))
    return { name: watched.name, health: 'alive', lastSign, why: `pid ${watched.pid}, a live lease` }
  return { name: watched.name, health: 'unknown', lastSign, why: `pid ${watched.pid}, no fresh event and no live lease` }
}

function roleHealth(bus: BoardReads, now: Date, role: string, name: string): ComponentHealth {
  const reading = roleReadings(bus).find(row => row.role === role)
  if (reading === undefined)
    return { name, health: 'unknown', lastSign: null, why: 'no role record in bus.db' }
  if (reading.lease_until !== null && reading.lease_until > now.toISOString())
    return { name, health: 'alive', lastSign: reading.ts, why: `${reading.state}, lease until ${reading.lease_until}` }
  if (reading.state === 'stopped' || reading.state === 'owner')
    return { name, health: 'down', lastSign: reading.ts, why: reading.state }
  return { name, health: 'unknown', lastSign: reading.ts, why: `${reading.state}${reading.pid === null ? '' : ` as pid ${reading.pid}`}, no fresh event and no live lease` }
}

function stageOf(row: PrRow): string {
  if (row.verdict_on_head === 'changes' || row.ci === 'red')
    return 'fixes'
  if (row.verdict_on_head === 'pass')
    return 'awaiting merge'
  if (row.ci === 'green')
    return 'review'
  return 'CI'
}

function markersOf(stage: string, down: ReadonlySet<string>): string[] {
  const worker = STAGE_WORKER[stage]
  return worker !== undefined && down.has(worker) ? [`${worker} down`] : []
}

function stageOfChain(chain: ChainRow): string {
  if (chain.state !== WAITING)
    return 'writing'
  return `waiting on ${chain.waiting_on.map(card => `#${String(card)}`).join(', ')}`
}

function executionBlock(bus: BoardReads, now: Date, chains: readonly ChainRow[], down: ReadonlySet<string>): ExecutionRow[] {
  const open = openPrRows(bus)
  const withPr = new Set(open.map(row => row.card))
  const writing = chains.filter(chain => chain.state !== 'stopped' && !withPr.has(chain.card_id))
    .map(chain => ({ card: chain.card_id, pr: null, stage: stageOfChain(chain), since: chain.since, review: null, markers: [] }))
  const reviewed = open.map((row) => {
    const stage = stageOf(row.open)
    return { card: row.card, pr: row.open.pr, stage, since: row.since, review: row.review, markers: [...markersOf(stage, down), ...(row.stop === null ? [] : [row.stop])] }
  })
  const past = mergedPastTheBus(bus)
    .filter(row => row.card_id !== null && ageMs(now, row.ts) <= PAST_THE_BUS_SHOWN_MS)
    .map(row => ({ card: row.card_id!, pr: row.pr, stage: `merged${row.commit_sha === null ? '' : ` ${row.commit_sha}`}`, since: row.ts, review: null, markers: [MERGE_PAST_THE_BUS] }))
  return [...writing, ...reviewed, ...past]
}

function lastProgress(bus: BoardReads, inWork: readonly number[]): string | null {
  if (inWork.length === 0)
    return bus.latestTs({ types: PROGRESS_EVENTS })
  return newest(inWork.map(card => bus.latestTs({ types: PROGRESS_EVENTS, card })))
}

function queueBlockedCause(inWork: readonly number[], blocked: readonly QueueCard[], ready: readonly QueueCard[]): string | null {
  const blocking = inWork.length === 0
    ? (ready.length === 0 ? blocked : [])
    : blocked.filter(card => inWork.includes(Number(card.card)))
  return blocking.length === 0 ? null : `queue blocked: ${blocking.map(card => `#${card.card} ${card.reason}`).join('; ')}`
}

function silentAtStep(bus: BoardReads, now: Date, inWork: readonly number[]): string | null {
  const silent = inWork.flatMap((card) => {
    const beat = cardContract(cardBodyReadsOf(bus.db), bus.cards, card)?.lastHeartbeat
    if (beat === null || beat === undefined)
      return []
    const minutes = Math.floor(ageMs(now, lastProgress(bus, [card]) ?? beat.ts) / 60_000)
    return [`#${card} no progress ${minutes} min, step ${beat.step ?? 'unknown'}`]
  })
  return silent.length === 0 ? null : silent.join('; ')
}

function progressOf(bus: BoardReads, now: Date, chains: readonly ChainRow[], health: readonly ComponentHealth[], queue: Pick<Board, 'blocked' | 'ready'>): Progress {
  const { blocked, ready } = queue
  const inWork = cardsInWork(bus, chains)
  const last = lastProgress(bus, inWork)
  if (ageMs(now, last) < NO_PROGRESS_MS)
    return { last, stalled: false, cause: null }
  const down = health.filter(component => component.health === 'down').map(component => component.name)
  if (down.length > 0)
    return { last, stalled: true, cause: `down: ${down.join(', ')}` }
  const queueBlocked = queueBlockedCause(inWork, blocked, ready)
  if (queueBlocked !== null)
    return { last, stalled: true, cause: queueBlocked }
  if (inWork.length === 0)
    return { last, stalled: false, cause: null }
  return { last, stalled: true, cause: silentAtStep(bus, now, inWork) ?? 'cause unknown' }
}

function link(name: string, green: boolean, fact: string): ContractLink {
  return { link: name, green, fact }
}

function writerLink(bus: BoardReads): ContractLink {
  const cutover = bus.events({ types: [CUTOVER], legacy: bus.eitherJournal, limit: 1 })[0]
  if (cutover === undefined)
    return link('one writer', false, `no ${CUTOVER} recorded`)
  const after = bus.countOf({ legacy: true, since: cutover.id })
  return link('one writer', after === 0, `${after} legacy events after the cutover`)
}

function judgedSilentLink(bus: BoardReads): ContractLink {
  const silent = bus.stillSilent()
  return link(SILENT_PROCESS, silent.length === 0, silent.length === 0 ? 'no process judged silent' : `judged silent, no heartbeat since: ${silent.map(judged => `${judged.process} (last beat ${judged.lastBeat})`).join(', ')}`)
}

function replayLink(bus: BoardReads, projections: Projections): ContractLink {
  const replayed = replayDifferences(bus.db, projections).differences.length === 0
  return link('replay', replayed, replayed ? 'matches' : 'differs')
}

function contractRow(bus: BoardReads, projections: Projections): ContractLink[] {
  const started = bus.countOf({ types: [CARD_STARTED] })
  const answered = bus.events({ types: [TASK_COMPLETED] }).filter(row => row.data?.queue === ANSWER_QUEUE).length
  const shards = bus.events({ types: [MERGE_DONE] }).filter(row => textOf(row.data?.rule) !== null && row.data?.rule !== AUTO_RULE).length
  const opened = bus.countOf({ types: [PR_OPENED] })
  const stateless = bus.cards.cardsWithTheirLines().filter(card => card.state === null).length
  const rejected = bus.countOf({ types: [REJECTED], legacy: bus.eitherJournal })
  const lastRestart = bus.latest({ types: [RESTARTED], legacy: bus.eitherJournal })?.id ?? 0
  const missed = bus.countOf({ types: [RESTART_MISSED], since: lastRestart, legacy: bus.eitherJournal })
  return [
    link('launch', started > 0, `${started} ${CARD_STARTED} from the bus`),
    link('answer', answered > 0, `${answered} answer tasks completed`),
    link('Shard', shards > 0, `${shards} ${MERGE_DONE} with a rule other than auto`),
    link('automaton', opened > 0 && stateless === 0, `${opened} pr.opened, ${stateless} cards without state`),
    writerLink(bus),
    replayLink(bus, projections),
    link(REJECTED, rejected === 0, `${rejected}`),
    link(RESTART_MISSED, missed === 0, `${missed} restart${missed === 1 ? '' : 's'} after a merge under scripts/bus did not happen within the limit and no supervisor start on newer code followed`),
    judgedSilentLink(bus),
  ]
}

function activeShard(bus: BoardReads, now: Date): ActiveShard | null {
  const shard = activeWindowShards(bus.db, bus.shardRows, now)[0]
  return shard === undefined ? null : { ...shard, leftMinutes: Math.ceil((Date.parse(shard.until) - now.getTime()) / 60_000) }
}

export function shardDecisions(bus: Pick<BoardReads, 'slices'>): ShardDecision[] {
  const stopped = bus.slices.where({ card: 'any', present: ['stop'], limit: SHOWN_SHARD_DECISIONS }).slice(SHARD_DECIDED, ['shard', 'wait', 'answer'], 'newest')
  return stopped.map(row => ({ card: row.card!, shard: String(row.fields.shard), wait: String(row.fields.wait), answer: String(row.fields.answer), ts: row.ts! }))
}

function taskQueues(bus: BoardReads, pulls: readonly BoardPull[], orders: LeaseOrders): TaskQueue[] {
  return bus.inGrantOrder(pulls, orders).map(({ queue, waiting }) => ({
    queue,
    leased: leasedTasks(bus, queue)
      .map(row => ({ taskKey: row.task_key, card: row.card_id, holder: row.actor, leaseGen: row.lease_gen, since: row.ts })),
    waiting: waiting.map(task => ({ taskKey: task.taskKey, card: task.cardId })),
  })).filter(queue => queue.leased.length + queue.waiting.length > 0)
}

export function readBoard(sources: BoardSources): Board {
  const { bus, now } = sources
  const chains = undroppedChains(bus, allChains(bus))
  const signs = bus.lastTsPerActor()
  const health = [
    ...sources.watched.map(watched => componentHealth(bus, signs, now, watched)),
    roleHealth(bus, now, 'operator', 'Operator'),
    roleHealth(bus, now, 'miko', 'Miko'),
  ]
  const down = new Set(health.filter(component => component.health === 'down').map(component => component.name))
  const queue = projectedQueue(bus, now)
  return {
    at: now.toISOString(),
    goal: goalOf(bus.db, now, { busReads: () => bus, cardReads: () => bus.cards }),
    ...queue,
    window: health.find(component => component.name === 'Operator')!,
    shard: activeShard(bus, now),
    shardDecisions: shardDecisions(bus),
    execution: executionBlock(bus, now, chains, down),
    health,
    progress: progressOf(bus, now, chains, health, queue),
    contract: contractRow(bus, sources.projections),
    queues: taskQueues(bus, sources.pulls, sources.leaseOrders),
    gauges: cardGauges(bus),
    windowGauges: windowGauges(bus.slices.slice(WINDOW_HEARTBEAT, WINDOW_GAUGE_FIELDS, 'last')[0]),
  }
}

function inFlightCardsOf(db: DatabaseSync): number[] {
  return [...stateEventsOfCardsIn(db, IN_FLIGHT_CARDS).keys()].sort((a, b) => a - b)
}

class BusOverhead {
  readonly ledger: DayLedger
  private readonly cards: InFlightOverheads
  private inFlight: { at: number, rows: CardOverheadRow[] } | null = null

  constructor(private readonly db: DatabaseSync, read: LedgerRead) {
    this.ledger = new DayLedger(read)
    this.cards = new InFlightOverheads(read)
  }

  inFlightAt(now: Date): CardOverheadRow[] {
    if (this.inFlight?.at !== now.getTime())
      this.inFlight = { at: now.getTime(), rows: this.cards.rowsAt(inFlightCardsOf(this.db), now.getTime()) }
    return this.inFlight.rows
  }
}

export interface OverheadBus {
  busReads: (db: DatabaseSync) => { events: LedgerRead }
}

class BusOverheads {
  private readonly byBus = new WeakMap<DatabaseSync, BusOverhead>()

  of(bus: OverheadBus, db: DatabaseSync): BusOverhead {
    const overhead = this.byBus.get(db) ?? new BusOverhead(db, bus.busReads(db).events)
    this.byBus.set(db, overhead)
    return overhead
  }
}

const BUS_OVERHEADS = new BusOverheads()

export function overheadWarningLines(bus: OverheadBus, db: DatabaseSync, now: Date): string[] {
  return overheadWarnings(BUS_OVERHEADS.of(bus, db).inFlightAt(now)).map(warning => warning.text)
}

export function overheadReadingOf(bus: OverheadBus, db: DatabaseSync, now: Date): OverheadReading {
  const overhead = BUS_OVERHEADS.of(bus, db)
  return { cards: overhead.inFlightAt(now), ...overhead.ledger.readingAt(now.getTime()) }
}
