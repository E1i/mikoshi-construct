import type { OwnerMoveRequest } from '../core/command-registry/owner-commands.js'
import type { OpenStore, WatchCursor } from '../core/repositories/watch-cursor-rows.js'
import type { CiReading } from '../ports/ci-reading.js'
import type { WindowPr } from './window-prs.js'
import { rmSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { PRIORITIES } from '../../src/card/parking.js'
import { IN_REVIEW_CARD, RUNNING_CARD, STOPPED_CARD } from '../core/card/card-automaton.js'
import { MIKO_WATCH_COMMAND } from '../core/command-registry/owner-commands.js'
import { BOARD_ALARM, CARD_CLOSED, CARD_CONTINUED, CARD_DROPPED, CARD_STARTED, CARD_STOPPED, CARD_WAITING, DECISION_RECORDED, GHOST_LINE, MERGE_DONE, OWNER_WAIT_CLOSED, OWNER_WAIT_OPENED, POLICY_DENIED, PR_CLOSED, PR_OBSERVED, PROCESS_JUDGED, REQUEST_DONE, REQUEST_REFUSED, REVIEW_RECORDED, SESSION_STALLED, TASK_COMPLETED, TASK_EXPIRED, TASK_RELEASED, WINDOW_WOKEN, WITNESS_RECORDED, WORKER_DOWN } from '../core/events/events.js'
import { ARRAYS_TOO, objectOrEmpty } from '../core/events/stored-event.js'
import { REVIEW_ROUNDS_SPENT } from '../nodes/review/review-executor.js'
import { ciWord } from '../ports/ci-reading.js'
import { USER_SETTINGS } from '../ports/client/claude/adapter.js'
import { CARD_PROCESS, WINDOW_PROCESS } from '../supervisor/heartbeat.js'
import { ReleaseLoops, textOf } from './release-loop.js'
import { ONCE_STORE, OnceStore, parentGone, WatchCursorRefusal } from './watch-cursor-repository.js'
import { WatchRefusal } from './watch-refusal.js'
import { legacyCursor, signalIdentity, withWoken, withWokenSignals } from './watch-store.js'
import { LOOP_PROCESS } from './window-heartbeat.js'

export { USER_SETTINGS }
export { parseWokenStalls, signalIdentity, withWoken, withWokenSignals } from './watch-store.js'

export const STOP_EVENT = 'relaunch-stop'
export const WAKING_EVENTS = ['merge', 'fall', 'relaunch-stop', 'stop']
export const WAKING_BUS_EVENTS = [GHOST_LINE, STOP_EVENT, REVIEW_RECORDED, MERGE_DONE, PR_CLOSED, CARD_CLOSED, PR_OBSERVED, REVIEW_ROUNDS_SPENT, CARD_STOPPED, CARD_WAITING, POLICY_DENIED, TASK_EXPIRED, WORKER_DOWN, PROCESS_JUDGED, REQUEST_REFUSED, REQUEST_DONE, WITNESS_RECORDED, OWNER_WAIT_OPENED, BOARD_ALARM, SESSION_STALLED, OWNER_WAIT_CLOSED, DECISION_RECORDED]
export const OWNER_ANSWER_TYPES = { waitOpened: OWNER_WAIT_OPENED, waitClosed: OWNER_WAIT_CLOSED, decided: DECISION_RECORDED, cardWaiting: CARD_WAITING, turns: [CARD_STARTED, CARD_CONTINUED, CARD_CLOSED, CARD_DROPPED], fieldsOf: payloadOf }
const RELEASE_TYPES = { released: TASK_RELEASED, completed: TASK_COMPLETED, fieldsOf: payloadOf }
export const RELEASE_LOOP_TYPES = [TASK_RELEASED, TASK_COMPLETED]
export const QUIET_WAKING_EVENTS = [OWNER_WAIT_OPENED, OWNER_WAIT_CLOSED, BOARD_ALARM]
const OWNER_MOVE_KINDS: ReadonlySet<unknown> = new Set(['owner.answer', 'owner.takeover', 'owner.launch', 'owner.requeue', 'owner.drop'] satisfies ('owner.answer' | OwnerMoveRequest)[])
const REQUEST_OUTCOMES = [REQUEST_DONE, REQUEST_REFUSED]
export const QUIET_HELD_CARD_EVENTS = [MERGE_DONE, CARD_STOPPED]
export const HEAD_BOUND_EVENTS = [STOP_EVENT, REVIEW_RECORDED, REVIEW_ROUNDS_SPENT, CARD_STOPPED]
export const FAILED_CI = 'red'
export const PASSED_CI = 'green'
export const RED_WITNESS = 'red'
export const GREEN_WITNESS = 'green'
export const UNCHECKED_WITNESS = 'unchecked'
const STUCK_WITNESS: ReadonlySet<unknown> = new Set([RED_WITNESS, UNCHECKED_WITNESS])
export const DENIALS_IN_A_ROW = 2
export const STALL_MS = 20 * 60_000
export const BUS_ALIVE_MS = 2 * 60_000
export const IN_FLIGHT_CARDS = [RUNNING_CARD, IN_REVIEW_CARD]
export const OPEN_PR = 'open'
export const CLOSED_PR = 'closed'
export const POLL_MS = 500
export const USAGE = `usage: ${MIKO_WATCH_COMMAND} [--once [--card <N>] | --tail]`
export const ONCE = '--once'
export const CARD = '--card'
export const TAIL = '--tail'
export const CATCHUP_LAG = 100
export const WATCHING = 'miko:watch: what is already there is read; watching for what comes next'
export const WATCHING_FROM_CURSOR = 'miko:watch: reading from the --once cursor; watching'
export const LEGACY_CURSOR = 'miko-watch.json'
export const WOKEN_STALLS = 'miko-watch-stalls.json'
export const WOKEN_SIGNALS = 'miko-watch-signals.json'
export const FACTORY_DOWN_MS = 10 * 60_000
export const FACTORY_START = 'miko start'
export const FACTORY_DOWN = 'factory down'
export const BOARD_STALE = 'board stale'
export const BOARD_BUILD_LIMIT_MS = 120_000
export const DOWNS_READ_MS = 30_000
const NOT_A_BUS_WORKER = [CARD_PROCESS, WINDOW_PROCESS, LOOP_PROCESS]

export function lastWorkerBeat(beats: readonly { process: string, ts: string }[]): string | undefined {
  return beats.filter(beat => !NOT_A_BUS_WORKER.some(prefix => beat.process.startsWith(prefix))).map(beat => beat.ts).sort().at(-1)
}

export function downsOf(lastBeat: string | undefined, now: number): WatchSignal[] {
  const silentMs = lastBeat === undefined ? 0 : now - Date.parse(lastBeat)
  if (lastBeat === undefined || silentMs <= FACTORY_DOWN_MS)
    return []
  return [{ kind: FACTORY_DOWN, subject: 'bus workers', facts: lastBeat, line: `${FACTORY_DOWN}: no bus worker wrote a heartbeat for ${Math.floor(silentMs / 60_000)} minutes, the last at ${lastBeat}; the factory does not start by itself, the window raises it with ${FACTORY_START}` }]
}

export interface BoardTimer {
  BOARD_STALE_TICKS: number
  BOARD_TIMER_PERIOD_MS: number
}

export interface BoardBeat {
  ts: string
  building: boolean
}

export function boardStaleOf({ BOARD_STALE_TICKS, BOARD_TIMER_PERIOD_MS }: BoardTimer, last: BoardBeat | undefined, now: number): WatchSignal[] {
  if (last === undefined)
    return []
  const { ts: lastBeat, building } = last
  const silentMs = now - Date.parse(lastBeat)
  if (silentMs <= (building ? BOARD_BUILD_LIMIT_MS : BOARD_STALE_TICKS * BOARD_TIMER_PERIOD_MS))
    return []
  const stale = { kind: BOARD_STALE, subject: 'board timer', facts: lastBeat }
  if (building)
    return [{ ...stale, line: `${BOARD_STALE}: the board build which began at ${lastBeat} has not ended for ${Math.floor(silentMs / 1000)} s, past the limit of ${BOARD_BUILD_LIMIT_MS / 1000} s; the board page is not being rewritten, and what it shows is older than that build` }]
  return [{ ...stale, line: `${BOARD_STALE}: the board timer wrote no beat for ${Math.floor(silentMs / BOARD_TIMER_PERIOD_MS)} board ticks of ${BOARD_TIMER_PERIOD_MS / 1000} s, the last at ${lastBeat}; the board page is not being rewritten, and what it shows is as old as that beat` }]
}

export function parentGoneLine(parent: number): string {
  return `miko:watch: the parent process ${parent} is gone; the watch exits and releases the cursor`
}

export function skippedLine(busId: number): string {
  return `skipped through bus id ${busId}`
}

export interface DenialRun { reason: string, count: number }

export interface WatchState {
  busId: number
  ciByPr: Map<number | null, { head: string | null, ci: CiReading | null }>
  witnessByPr: Map<number | null, unknown>
  deniedByTask: Map<string, DenialRun>
  releaseLoops: ReleaseLoops
  windowPrs: ReadonlySet<number>
  ownRequest: (request: number) => boolean
  heldQueues: readonly string[]
  stalls: Set<string>
  stuck: Set<string>
  signals: Map<string, string>
}

export interface WatchSignal { kind: string, subject: string, facts: string, line: string }

export interface CardActivity {
  cardId: number
  lastEventId: number
  lastType: string
  lastTs: string
}

export interface StuckPr {
  pr: number
  cardId: number
  head: string | null
  reason: string
  priority: string | null
}

export interface BusEvent {
  id: number
  type: string
  cardId: number | null
  pr: number | null
  head: string | null
  payload: string
  ts?: string
}

export interface WatchDeps {
  bus: string
  heldQueues: readonly string[]
  openStore: OpenStore
  lastBusId: () => number
  busEventsAfter: (id: number) => BusEvent[]
  observedUpTo: (id: number) => BusEvent[]
  witnessedUpTo: (id: number) => BusEvent[]
  deniedUpTo: (id: number) => BusEvent[]
  releasedUpTo: (id: number) => BusEvent[]
  windowPrs: () => ReadonlySet<number>
  ownRequest: (request: number) => boolean
  observedHeads: (pr: number, beforeId: number) => string[]
  stalls: () => CardActivity[]
  stuck: () => StuckPr[]
  wokenStalls: () => ReadonlyMap<number, number>
  rememberStalls: (woken: readonly CardActivity[]) => void
  signals?: (now: number) => WatchSignal[]
  wokenSignals: () => ReadonlyMap<string, string>
  rememberSignals: (woken: readonly WatchSignal[]) => void
  quiet?: () => boolean
  windowHolds?: (card: number) => boolean
  woken?: (wake: Wake) => void
  emit: (line: string) => Promise<void>
  beforeCommit: () => Promise<void>
  beat: () => void
}

export interface Wake { through: number, lines: number, quiet: boolean, card?: number }

export interface Delivery { line: string | null, cursor: WatchCursor }

type QuietDeps = Pick<WatchDeps, 'quiet' | 'windowHolds' | 'ownRequest'>

export function quietOn(deps: Pick<WatchDeps, 'quiet'>): boolean {
  return deps.quiet?.() === true
}

export function quietLets(deps: QuietDeps, quiet: boolean = quietOn(deps)): (event: BusEvent) => boolean {
  if (!quiet)
    return () => true
  return (event) => {
    if (QUIET_WAKING_EVENTS.includes(event.type))
      return true
    if (REQUEST_OUTCOMES.includes(event.type))
      return OWNER_MOVE_KINDS.has(payloadOf(event.payload).kind) && !answersOwnRequest(deps, event)
    const card = cardOfEvent(event)
    return QUIET_HELD_CARD_EVENTS.includes(event.type) && card !== null && deps.windowHolds?.(card) === true
  }
}

export interface WatchArgs { once: boolean, card?: number, tail?: true }

export function parseWatchArgs(args: string[]): WatchArgs | undefined {
  if (args.includes(TAIL))
    return args.length === 1 ? { once: false, tail: true } : undefined
  let afterCard = false
  let once = false
  let card: number | undefined
  for (const arg of args) {
    if (afterCard) {
      if (card !== undefined || !/^[1-9]\d*$/.test(arg))
        return undefined
      card = Number(arg)
      afterCard = false
      continue
    }
    if (arg === ONCE) {
      once = true
      continue
    }
    if (arg !== CARD)
      return undefined
    afterCard = true
  }
  if (afterCard || (card !== undefined && !once))
    return undefined
  return card === undefined ? { once } : { once, card }
}

function ghostLineCard(payload: string): number | null {
  const task = payloadOf(payload).task
  const id = typeof task === 'string' ? task : ''
  return /^[1-9]\d*$/.test(id) ? Number(id) : null
}

export const ROUND_LIMIT_NEEDS_OWNER = 'round limit reached, the bus queues no further review; owner decision needed: allow-merge'

export function payloadOf(payload: string): Record<string, unknown> {
  return objectOrEmpty(payload, ARRAYS_TOO)
}

function denialReason(payload: Record<string, unknown>): string {
  return textOf(payload, 'reason') ?? textOf(payload, 'rule') ?? '-'
}

function refusedByAuthority(payload: Record<string, unknown>): boolean {
  return payload.kind === 'authority' && payload.refused === true
}

export function denialLine(payload: string): string {
  const parsed = payloadOf(payload)
  if (refusedByAuthority(parsed))
    return `refused by authority: rule ${denialReason(parsed)}; only the owner lifts it`
  return `second in a row for one task: reason ${denialReason(parsed)}; settings ${textOf(parsed, 'settings') ?? USER_SETTINGS}`
}

export function busLine(event: BusEvent): string {
  const head = `bus ${event.type} card ${event.cardId ?? '-'} pr ${event.pr ?? '-'}`
  if (event.type === REVIEW_ROUNDS_SPENT)
    return `${head} ${ROUND_LIMIT_NEEDS_OWNER} ${event.payload}`
  if (event.type === POLICY_DENIED)
    return `${head} ${denialLine(event.payload)} ${event.payload}`
  return `${head} ${event.payload}`
}

export function stallKey(stall: CardActivity): string {
  return `${stall.cardId}:${stall.lastEventId}`
}

export function stallLine(stall: CardActivity, now: number): string {
  const minutes = Math.floor((now - Date.parse(stall.lastTs)) / 60_000)
  return `stall card ${stall.cardId}: no new event for ${minutes} minutes since ${stall.lastType} at ${stall.lastTs}, while the bus is alive`
}

export function stalledOf(cards: CardActivity[], lastPulseTs: string | undefined, now: number): CardActivity[] {
  if (lastPulseTs === undefined || now - Date.parse(lastPulseTs) > BUS_ALIVE_MS)
    return []
  return cards.filter(card => now - Date.parse(card.lastTs) > STALL_MS)
}

function stuckReason(open: WindowPr): string | null {
  if (open.ci === FAILED_CI)
    return 'red CI'
  return open.cardState === STOPPED_CARD ? 'card stopped' : null
}

function priorityRank(priority: string | null): number {
  const rank = (PRIORITIES as readonly (string | null)[]).indexOf(priority)
  return rank === -1 ? PRIORITIES.length : rank
}

export function stuckOf(open: WindowPr[]): StuckPr[] {
  return open
    .flatMap((each) => {
      const reason = stuckReason(each)
      return reason === null ? [] : [{ pr: each.pr, cardId: each.cardId, head: each.head, reason, priority: each.priority }]
    })
    .sort((a, b) => priorityRank(a.priority) - priorityRank(b.priority) || a.pr - b.pr)
}

export function stuckKey(stuck: StuckPr): string {
  return `${stuck.pr}:${stuck.head ?? '-'}:${stuck.reason}`
}

export function stuckLine(stuck: StuckPr): string {
  return `stuck PR #${stuck.pr} card ${stuck.cardId}: ${stuck.reason}, priority ${stuck.priority ?? '-'}; the window moves it before it takes a new card`
}

export function wakingEvent(line: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(line)
    const event = typeof parsed === 'object' && parsed !== null ? (parsed as { event?: unknown }).event : undefined
    return typeof event === 'string' && WAKING_EVENTS.includes(event.toLowerCase()) ? event : undefined
  }
  catch {
    return undefined
  }
}

export function watchState(deps: WatchDeps): WatchState {
  const busId = deps.lastBusId()
  return { busId, ciByPr: new Map(), witnessByPr: new Map(), deniedByTask: denialsUpTo(deps, busId), releaseLoops: ReleaseLoops.upTo(RELEASE_TYPES, deps.releasedUpTo(busId)), windowPrs: deps.windowPrs(), ownRequest: deps.ownRequest, heldQueues: deps.heldQueues, stalls: new Set(deps.stalls().map(stallKey)), stuck: new Set(deps.stuck().map(stuckKey)), signals: new Map(deps.wokenSignals()) }
}

function ciInPayload(payload: string): CiReading | null {
  return ciWord(payloadOf(payload).ci)
}

function verdictOf(payload: string): unknown {
  return payloadOf(payload).verdict
}

type BusMemory = Pick<WatchState, 'ciByPr' | 'witnessByPr' | 'deniedByTask' | 'releaseLoops' | 'windowPrs' | 'ownRequest' | 'heldQueues'>

function busMemoryUpTo(deps: WatchDeps, busId: number): BusMemory {
  const ciByPr: BusMemory['ciByPr'] = new Map(deps.observedUpTo(busId).map(event => [event.pr, { head: event.head, ci: ciInPayload(event.payload) }]))
  const witnessByPr: BusMemory['witnessByPr'] = new Map(deps.witnessedUpTo(busId).map(event => [event.pr, verdictOf(event.payload)]))
  return { ciByPr, witnessByPr, deniedByTask: denialsUpTo(deps, busId), releaseLoops: ReleaseLoops.upTo(RELEASE_TYPES, deps.releasedUpTo(busId)), windowPrs: deps.windowPrs(), ownRequest: deps.ownRequest, heldQueues: deps.heldQueues }
}

function ciTurns(state: BusMemory, event: BusEvent): boolean {
  const before = state.ciByPr.get(event.pr)
  const now = { head: event.head, ci: ciInPayload(event.payload) }
  state.ciByPr.set(event.pr, now)
  const changed = before?.ci !== now.ci || before?.head !== now.head
  if (now.ci === FAILED_CI)
    return changed
  return now.ci === PASSED_CI && changed && event.pr !== null && state.windowPrs.has(event.pr)
}

function witnessTurns(state: BusMemory, event: BusEvent): boolean {
  const before = state.witnessByPr.get(event.pr)
  const now = verdictOf(event.payload)
  state.witnessByPr.set(event.pr, now)
  return STUCK_WITNESS.has(now) || (now === GREEN_WITNESS && STUCK_WITNESS.has(before))
}

function answersOwnRequest(state: Pick<BusMemory, 'ownRequest'>, event: BusEvent): boolean {
  const request = payloadOf(event.payload).request
  return Number.isSafeInteger(request) && state.ownRequest(request as number)
}

function deniedTask(event: BusEvent, payload: Record<string, unknown>): string {
  return [event.cardId ?? '-', event.pr ?? '-', event.head ?? '-', textOf(payload, 'command') ?? '-'].join(':')
}

function denialRunWakes(state: Pick<BusMemory, 'deniedByTask'>, event: BusEvent): boolean {
  const payload = payloadOf(event.payload)
  const task = deniedTask(event, payload)
  const reason = denialReason(payload)
  const before = state.deniedByTask.get(task)
  const count = before?.reason === reason ? before.count + 1 : 1
  state.deniedByTask.set(task, { reason, count })
  return count === (refusedByAuthority(payload) ? 1 : DENIALS_IN_A_ROW)
}

function denialsUpTo(deps: WatchDeps, busId: number): Map<string, DenialRun> {
  const seen: Pick<BusMemory, 'deniedByTask'> = { deniedByTask: new Map() }
  for (const event of deps.deniedUpTo(busId))
    denialRunWakes(seen, event)
  return seen.deniedByTask
}

export function wakesTheWindow(state: BusMemory, event: BusEvent): boolean {
  if (RELEASE_LOOP_TYPES.includes(event.type))
    return state.releaseLoops.wakes(event)
  if (!WAKING_BUS_EVENTS.includes(event.type))
    return false
  if (event.type === PR_OBSERVED)
    return ciTurns(state, event)
  if (event.type === WITNESS_RECORDED)
    return witnessTurns(state, event)
  if (event.type === REQUEST_DONE)
    return answersOwnRequest(state, event) || quietLets(state, true)(event)
  if (event.type === POLICY_DENIED)
    return denialRunWakes(state, event)
  if (event.type === TASK_EXPIRED)
    return ofHeldQueue(state, payloadOf(event.payload))
  if (event.type === GHOST_LINE)
    return wakingEvent(event.payload) !== undefined
  return true
}

function ofHeldQueue(state: Pick<BusMemory, 'heldQueues'>, payload: Record<string, unknown>): boolean {
  const queue = textOf(payload, 'queue')
  return queue !== undefined && state.heldQueues.includes(queue)
}

export function ofSupersededHead(event: BusEvent, deps: Pick<WatchDeps, 'observedHeads'>): boolean {
  if (!HEAD_BOUND_EVENTS.includes(event.type) || event.pr === null || event.head === null)
    return false
  const heads = deps.observedHeads(event.pr, event.id)
  const current = heads.at(-1)
  return current !== undefined && current !== event.head && heads.includes(event.head)
}

function busLines(state: WatchState, deps: WatchDeps): string[] {
  state.windowPrs = deps.windowPrs()
  const events = deps.busEventsAfter(state.busId)
  for (const event of events)
    state.busId = Math.max(state.busId, event.id)
  const lets = quietLets(deps)
  return events.filter(event => wakesTheWindow(state, event) && !ofSupersededHead(event, deps) && lets(event)).map(event => state.releaseLoops.wokenLine(event, busLine))
}

function newStalls(known: Set<string>, deps: WatchDeps): CardActivity[] {
  const fresh = deps.stalls().filter(stall => !known.has(stallKey(stall)))
  for (const stall of fresh)
    known.add(stallKey(stall))
  return fresh
}

function newStuck(known: Set<string>, deps: WatchDeps): StuckPr[] {
  const fresh = deps.stuck().filter(stuck => !known.has(stuckKey(stuck)))
  for (const stuck of fresh)
    known.add(stuckKey(stuck))
  return fresh
}

export function newSignals(woken: ReadonlyMap<string, string>, signals: readonly WatchSignal[]): WatchSignal[] {
  return signals.filter(signal => woken.get(signalIdentity(signal)) !== signal.facts)
}

export function tick(state: WatchState, deps: WatchDeps, now: number): string[] {
  const quiet = quietOn(deps)
  const stuck = newStuck(state.stuck, deps).map(stuckLine)
  const stalls = newStalls(state.stalls, deps).map(stall => stallLine(stall, now))
  const signals = newSignals(state.signals, deps.signals?.(now) ?? [])
  state.signals = withWokenSignals(state.signals, signals)
  return [...busLines(state, deps), ...signals.map(signal => signal.line), ...(quiet ? [] : [...stuck, ...stalls])]
}

export function cardOfEvent(event: BusEvent): number | null {
  if (event.cardId === null && event.type === GHOST_LINE)
    return ghostLineCard(event.payload)
  if (event.cardId !== null || event.type !== PROCESS_JUDGED)
    return event.cardId
  const name = textOf(payloadOf(event.payload), 'process') ?? ''
  const id = name.startsWith(CARD_PROCESS) ? name.slice(CARD_PROCESS.length) : ''
  return /^[1-9]\d*$/.test(id) ? Number(id) : null
}

export function caughtUpLine(from: number, to: number): string {
  return `miko:watch: the cursor was ${to - from} bus events behind (bus id ${from} → ${to}); the latest waking event per card and PR follows, older ones are collapsed`
}

export function tailLine(from: number, to: number): string {
  return `miko:watch: the cursor moved to the bus tail, bus id ${from} → ${to}; earlier events are not delivered`
}

function latestKey(event: BusEvent): string {
  const card = cardOfEvent(event)
  if (card !== null)
    return `card ${card}`
  return event.pr === null ? `type ${event.type}` : `pr ${event.pr}`
}

function catchUp(cursor: WatchCursor, deps: WatchDeps, seen: BusMemory, end: number, card: number | undefined): Delivery {
  const latest = new Map<string, BusEvent>()
  const lets = quietLets(deps)
  for (const event of deps.busEventsAfter(cursor.busId)) {
    if (event.id > end)
      break
    if (wakesTheWindow(seen, event) && !ofSupersededHead(event, deps) && lets(event) && (card === undefined || cardOfEvent(event) === card))
      latest.set(latestKey(event), event)
  }
  const atEnd = { ...cursor, busId: end }
  if (latest.size === 0)
    return { line: null, cursor: atEnd }
  const lines = [...latest.values()].sort((a, b) => a.id - b.id).map(event => seen.releaseLoops.wokenLine(event, busLine))
  return { line: [caughtUpLine(cursor.busId, end), ...lines].join('\n'), cursor: atEnd }
}

export function selectOnce(cursor: WatchCursor, deps: WatchDeps, card?: number): Delivery | undefined {
  const end = deps.lastBusId()
  if (end < cursor.busId)
    throw new WatchRefusal(`miko:watch: the bus ${deps.bus} ends at event ${end}, before the cursor's event ${cursor.busId}; it was replaced or cut`)
  const seen = busMemoryUpTo(deps, cursor.busId)
  if (end - cursor.busId > CATCHUP_LAG)
    return catchUp(cursor, deps, seen, end, card)
  let skipped: Delivery | undefined
  const lets = quietLets(deps)
  for (const event of deps.busEventsAfter(cursor.busId)) {
    if (event.id > end)
      return skipped
    if (!wakesTheWindow(seen, event))
      continue
    if (!ofSupersededHead(event, deps) && lets(event) && (card === undefined || cardOfEvent(event) === card))
      return { line: seen.releaseLoops.wokenLine(event, busLine), cursor: { ...cursor, busId: event.id } }
    skipped = { line: null, cursor: { ...cursor, busId: event.id } }
  }
  return skipped
}

function wokenBefore(woken: ReadonlyMap<number, number>, stall: CardActivity): boolean {
  return stall.lastEventId <= (woken.get(stall.cardId) ?? 0)
}

interface StuckLines { text: string, stuck: StuckPr[], stalled: CardActivity[], signals: WatchSignal[] }

function stuckLines(known: ReadonlySet<string>, deps: WatchDeps, card: number | undefined, now: number): StuckLines | undefined {
  const quiet = quietOn(deps)
  const ofCard = (cardId: number): boolean => card === undefined || cardId === card
  const stuck = quiet ? [] : deps.stuck().filter(each => !known.has(stuckKey(each)) && ofCard(each.cardId))
  const woken = deps.wokenStalls()
  const stalled = quiet ? [] : deps.stalls().filter(stall => !wokenBefore(woken, stall) && ofCard(stall.cardId))
  const signals = newSignals(deps.wokenSignals(), deps.signals?.(now) ?? [])
  const lines = [...signals.map(signal => signal.line), ...stuck.map(stuckLine), ...stalled.map(stall => stallLine(stall, now))]
  return lines.length === 0 ? undefined : { text: lines.join('\n'), stuck, stalled, signals }
}

export interface PendingWake {
  line: string
  cursor: WatchCursor
  told: Pick<StuckLines, 'stuck' | 'stalled' | 'signals'>
  settle: () => Promise<void>
}

export function stuckAlready(deps: Pick<WatchDeps, 'stuck'>): Set<string> {
  return new Set(deps.stuck().map(stuckKey))
}

function toldBy(unsettled: readonly PendingWake[], deps: WatchDeps): WatchDeps {
  return {
    ...deps,
    wokenStalls: () => withWoken(deps.wokenStalls(), unsettled.flatMap(wake => wake.told.stalled)),
    wokenSignals: () => withWokenSignals(deps.wokenSignals(), unsettled.flatMap(wake => wake.told.signals)),
  }
}

export function pendingWake(store: OnceStore, deps: WatchDeps, knownStuck: Set<string>, now: () => number, card?: number, unsettled: readonly PendingWake[] = []): PendingWake | undefined {
  deps.beat()
  const from = unsettled.at(-1)?.cursor ?? store.cursor()
  const selected = selectOnce(from, deps, card)
  if (selected?.line === null && unsettled.length === 0) {
    store.write(selected.cursor)
    store.commit()
    console.error(skippedLine(selected.cursor.busId))
  }
  const stuck = selected?.line == null ? stuckLines(new Set([...knownStuck, ...unsettled.flatMap(wake => wake.told.stuck.map(stuckKey))]), toldBy(unsettled, deps), card, now()) : undefined
  const delivery = stuck === undefined ? selected : { line: stuck.text, cursor: unsettled.length === 0 ? store.cursor() : from }
  if (delivery?.line == null)
    return undefined
  const { line, cursor } = delivery
  const settle = async (): Promise<void> => {
    deps.woken?.({ through: cursor.busId, lines: line.split('\n').length, quiet: quietOn(deps), ...(card === undefined ? {} : { card }) })
    if (stuck !== undefined && stuck.signals.length > 0)
      deps.rememberSignals(stuck.signals)
    store.write(cursor)
    await deps.beforeCommit()
    store.commit()
    stuck?.stuck.forEach(each => knownStuck.add(stuckKey(each)))
    if (stuck !== undefined && stuck.stalled.length > 0)
      deps.rememberStalls(stuck.stalled)
  }
  return { line, cursor, told: { stuck: stuck?.stuck ?? [], stalled: stuck?.stalled ?? [], signals: stuck?.signals ?? [] }, settle }
}

export async function deliverOnce(store: OnceStore, deps: WatchDeps, now: () => number, card?: number, orphaned: () => string | undefined = () => undefined): Promise<void> {
  const knownStuck = stuckAlready(deps)
  for (;;) {
    const gone = orphaned()
    if (gone !== undefined)
      throw new WatchRefusal(gone)
    const wake = pendingWake(store, deps, knownStuck, now, card)
    if (wake === undefined) {
      await new Promise(resolve => setTimeout(resolve, POLL_MS))
      continue
    }
    try {
      await deps.emit(wake.line)
    }
    catch (error) {
      throw new WatchRefusal(`miko:watch: the line could not be written to stdout (${(error as Error).message}); the cursor stays where it was`)
    }
    await wake.settle()
    return
  }
}

export function emitLine(line: string): Promise<void> {
  return new Promise((resolve, reject) => {
    process.stdout.once('error', reject)
    process.stdout.write(`${line}\n`, (error) => {
      if (error)
        reject(error)
      else
        resolve()
    })
  })
}

export function wakeKey(actor: string, wake: Wake, ts: string): string {
  return `${WINDOW_WOKEN}:${actor}:${wake.through}:${ts}`
}

export function isWatchRefusal(error: unknown): error is Error {
  return error instanceof WatchRefusal || error instanceof WatchCursorRefusal
}

export function openOnceStore(handoff: string, deps: WatchDeps, now: () => number): OnceStore {
  const legacy = path.join(handoff, LEGACY_CURSOR)
  const store = OnceStore.open(deps.openStore, path.join(handoff, ONCE_STORE), { file: legacy, text: legacyCursor(legacy) }, () => ({ offset: 0, busId: deps.lastBusId() }), now)
  if (store.opened.kind === 'migrated')
    rmSync(legacy, { force: true })
  return store
}

export function runTail(handoff: string, deps: WatchDeps, now: () => number): string {
  const store = openOnceStore(handoff, deps, now)
  try {
    const cursor = store.cursor()
    const end = deps.lastBusId()
    if (end < cursor.busId)
      throw new WatchRefusal(`miko:watch: the bus ${deps.bus} ends at event ${end}, before the cursor's event ${cursor.busId}; it was replaced or cut`)
    store.write({ ...cursor, busId: end })
    store.commit()
    return tailLine(cursor.busId, end)
  }
  finally {
    store.close()
  }
}

export async function runOnce(handoff: string, deps: WatchDeps, now: () => number, card?: number): Promise<void> {
  const store = openOnceStore(handoff, deps, now)
  try {
    console.error(store.openedLine())
    console.error(WATCHING_FROM_CURSOR)
    await deliverOnce(store, deps, now, card, () => parentGone(store.owner) ? parentGoneLine(store.owner.parent) : undefined)
  }
  finally {
    store.close()
  }
}

export async function watchForever(deps: WatchDeps, now: () => number): Promise<void> {
  const owner = { pid: process.pid, parent: process.ppid }
  const state = watchState(deps)
  console.error(WATCHING)
  for (;;) {
    if (parentGone(owner))
      throw new WatchRefusal(parentGoneLine(owner.parent))
    deps.beat()
    const lines = tick(state, deps, now())
    for (const line of lines)
      process.stdout.write(`${line}\n`)
    if (lines.length > 0)
      deps.woken?.({ through: state.busId, lines: lines.length, quiet: quietOn(deps) })
    await new Promise(resolve => setTimeout(resolve, POLL_MS))
  }
}
