import type { DatabaseSync } from 'node:sqlite'
import type { BusContract } from '../ports/bus-contract.js'
import type { PrGroup, PrPaths } from './group.js'
import type { OverlapDeclarations } from './overlap.js'
import { CARD_HELD, CARD_RELEASED, CONTENTION_SUSPENDED, declaredPayload, MAIN_ADVANCED, PR_CLOSED, PR_GROUPS, PR_OBSERVED, PR_OPENED, PR_ORDERED, TASK_COMPLETED, TASK_ENQUEUED, TASK_EXPIRED, TASK_FAILED, TASK_LEASED, TASK_RELEASED, TASK_REQUEUED, TASK_SUPERSEDED, TASK_WITHDRAWN } from '../events/events.js'
import { groupsOf } from './group.js'
import { modulesOf, orderDeclarationsAt, overlaps } from './overlap.js'

const TASK_QUEUED_AGAIN = [TASK_ENQUEUED, TASK_REQUEUED, TASK_RELEASED]
const TASK_ENDED = [TASK_COMPLETED, TASK_SUPERSEDED, TASK_WITHDRAWN]
const TASK_EVENTS = [...TASK_QUEUED_AGAIN, TASK_LEASED, ...TASK_ENDED, TASK_FAILED, TASK_EXPIRED]
const HOLD_EVENTS = [CARD_HELD, CARD_RELEASED]
export type OrderBus = Pick<BusContract, 'appendEvent'>

export const ORDER_EVENTS: readonly string[] = [PR_OBSERVED, PR_CLOSED, PR_OPENED, PR_ORDERED, MAIN_ADVANCED, CONTENTION_SUSPENDED, ...TASK_EVENTS, ...HOLD_EVENTS]
export const BUS_ORDERS = 'bus'
export const WINDOW_ORDERS = 'window'
export const ORDER_ACTOR = 'worker:supervisor:order'
const OWNER_QUESTION = 'decision'
const OWNER_MERGE = 'merge'
export const PASS_VERDICT = 'pass'
export const GREEN_CI = 'green'
export const DIRTY = 'dirty'
export const QUEUED_TASK = 'queued'
export const LEASED_TASK = 'leased'
export const ANSWER_QUEUE = 'answer'
export const TURN_QUEUES: readonly string[] = ['update', 'merge']

export interface OrderEvent {
  id: number
  type: string
  pr: number | null
  card?: number | null
  payload: Readonly<Record<string, unknown>>
}

export interface OrderTask {
  queue: string
  card: number | null
  pr: number | null
  state: string
}

export interface CardHold {
  owner: number | null
  takeover: number | null
}

export interface OrderedPr {
  pr: number
  card: number | null
  open: boolean
  life: number
  head: string | null
  headSince: number
  paths: readonly string[] | null
  ci: string | null
  verdict: string | null
  mergeable: string | null
}

interface MainStep {
  id: number
  paths: readonly string[]
  whole: boolean
}

export interface ShadowCounts {
  needsUpdate: number
  needsVerification: number
}

export interface SuspendedPair {
  prs: readonly [number, number]
  area: string | null
}

export interface PrOrder {
  prs: Map<number, OrderedPr>
  ranks: number[]
  mains: MainStep[]
  needsUpdate: Set<number>
  needsVerification: Set<number>
  counted: ShadowCounts
  through: number
  mainCi: string | null
  tasks: Map<string, OrderTask>
  holds: Map<number, CardHold>
  suspended: SuspendedPair[]
}

export interface TurnState {
  parked: (pr: number) => boolean
  holds: (pr: number) => boolean
  yields?: (pr: number) => boolean
}

export function emptyOrder(): PrOrder {
  return { prs: new Map(), ranks: [], mains: [], needsUpdate: new Set(), needsVerification: new Set(), counted: { needsUpdate: 0, needsVerification: 0 }, through: 0, mainCi: null, tasks: new Map(), holds: new Map(), suspended: [] }
}

function textOf(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

function pathsOf(value: unknown): string[] | null {
  return Array.isArray(value) && value.every(entry => typeof entry === 'string') ? value as string[] : null
}

function prNumberOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null
}

function newLife(pr: number, id: number, from?: OrderedPr, card: number | null = null): OrderedPr {
  return { pr, card: card ?? from?.card ?? null, open: true, life: id, head: from?.head ?? null, headSince: from?.headSince ?? id, paths: from?.paths ?? null, ci: null, verdict: null, mergeable: null }
}

function cardOf(event: OrderEvent): number | null {
  return prNumberOf(event.card) ?? prNumberOf(event.payload.card_id)
}

export const RED_CI = 'red'

export function redWhileMainGreen(order: PrOrder, life: OrderedPr): boolean {
  return life.ci === RED_CI && order.mainCi === GREEN_CI
}

function leaveTheOrder(order: PrOrder, pr: number): void {
  order.ranks = order.ranks.filter(ranked => ranked !== pr)
  order.needsUpdate.delete(pr)
  order.needsVerification.delete(pr)
}

function mark(set: Set<number>, pr: number, holds: boolean): boolean {
  if (!holds) {
    set.delete(pr)
    return false
  }
  if (set.has(pr))
    return false
  set.add(pr)
  return true
}

function judge(order: PrOrder, life: OrderedPr, declarations: OverlapDeclarations): void {
  const since = order.mains.filter(step => step.id > life.headSince)
  const needsUpdate = life.mergeable === DIRTY
    || redWhileMainGreen(order, life)
    || since.some(step => step.whole)
    || (life.paths !== null && overlaps(life.paths, since.flatMap(step => step.paths), declarations))
  if (mark(order.needsUpdate, life.pr, needsUpdate))
    order.counted.needsUpdate += 1
  if (mark(order.needsVerification, life.pr, !needsUpdate && since.length > 0))
    order.counted.needsVerification += 1
}

function openLives(order: PrOrder): OrderedPr[] {
  return [...order.prs.values()].filter(life => life.open)
}

function forgetMainsNoPrNeeds(order: PrOrder): void {
  const oldest = Math.min(...openLives(order).map(life => life.headSince))
  order.mains = order.mains.filter(step => step.id > oldest)
}

function observed(order: PrOrder, event: OrderEvent, pr: number, declarations: OverlapDeclarations): void {
  const known = order.prs.get(pr)
  const life = known?.open === true ? known : newLife(pr, event.id, known)
  const head = textOf(event.payload.head)
  const newHead = head !== life.head
  const recorded: OrderedPr = {
    ...life,
    card: cardOf(event) ?? life.card,
    head,
    headSince: newHead ? event.id : life.headSince,
    paths: pathsOf(event.payload.paths) ?? (newHead ? null : life.paths),
    ci: textOf(event.payload.ci),
    verdict: textOf(event.payload.verdict_on_head),
    mergeable: textOf(event.payload.mergeable),
  }
  order.prs.set(pr, recorded)
  judge(order, recorded, declarations)
}

function closed(order: PrOrder, pr: number): void {
  const known = order.prs.get(pr)
  if (known !== undefined)
    order.prs.set(pr, { ...known, open: false })
  leaveTheOrder(order, pr)
}

function opened(order: PrOrder, event: OrderEvent, pr: number): void {
  const known = order.prs.get(pr)
  if (known?.open !== true)
    order.prs.set(pr, newLife(pr, event.id, known, cardOf(event)))
  else if (known.card === null)
    order.prs.set(pr, { ...known, card: cardOf(event) })
}

function taskKeyOf(event: OrderEvent): string | null {
  return textOf(event.payload.task_key)
}

function stateAfter(event: OrderEvent): string | null {
  if (TASK_QUEUED_AGAIN.includes(event.type))
    return QUEUED_TASK
  if (event.type === TASK_LEASED)
    return LEASED_TASK
  if (event.type === TASK_FAILED)
    return textOf(event.payload.next) === QUEUED_TASK ? QUEUED_TASK : null
  if (event.type === TASK_EXPIRED)
    return event.payload.withdraw === true ? null : QUEUED_TASK
  return null
}

function taskMoved(order: PrOrder, event: OrderEvent): void {
  const key = taskKeyOf(event)
  if (key === null)
    return
  const known = order.tasks.get(key)
  const state = stateAfter(event)
  if (state === null) {
    order.tasks.delete(key)
    return
  }
  const queue = known?.queue ?? textOf(event.payload.queue) ?? key.split(':')[0]!
  order.tasks.set(key, { queue, card: known?.card ?? cardOf(event), pr: known?.pr ?? event.pr, state })
}

function holdMoved(order: PrOrder, event: OrderEvent): void {
  const card = cardOf(event)
  if (card === null)
    return
  const hold = order.holds.get(card) ?? { owner: null, takeover: null }
  if (event.type === CARD_HELD) {
    const layer = event.payload.takeover == null ? 'owner' : 'takeover'
    hold[layer] ??= event.id
  }
  else {
    const latest = hold.owner !== null && (hold.takeover === null || hold.owner > hold.takeover) ? 'owner' : 'takeover'
    hold[latest] = null
  }
  if (hold.owner === null && hold.takeover === null)
    order.holds.delete(card)
  else
    order.holds.set(card, hold)
}

function ordered(order: PrOrder, event: OrderEvent, pr: number): void {
  if (order.prs.get(pr)?.open !== true)
    return
  const before = prNumberOf(event.payload.before)
  const moved = textOf(event.payload.by) === WINDOW_ORDERS || before !== null
  if (!moved && order.ranks.includes(pr))
    return
  order.ranks = order.ranks.filter(ranked => ranked !== pr)
  const at = before === null || before === pr ? -1 : order.ranks.indexOf(before)
  if (at === -1)
    order.ranks.push(pr)
  else
    order.ranks.splice(at, 0, pr)
}

function suspendedPairOf(event: OrderEvent): SuspendedPair | null {
  const prs = Array.isArray(event.payload.prs) ? event.payload.prs.map(prNumberOf) : []
  const [first, second] = prs
  if (prs.length !== 2 || first == null || second == null || first === second)
    return null
  return { prs: first < second ? [first, second] : [second, first], area: textOf(event.payload.area) }
}

function contentionSuspended(order: PrOrder, event: OrderEvent): void {
  const pair = suspendedPairOf(event)
  if (pair !== null)
    order.suspended.push(pair)
}

function mainAdvanced(order: PrOrder, event: OrderEvent, declarations: OverlapDeclarations): void {
  order.mainCi = textOf(event.payload.ci) ?? order.mainCi
  order.mains.push({ id: event.id, paths: pathsOf(event.payload.paths) ?? [], whole: event.payload.pathsTruncated === true })
  for (const life of openLives(order))
    judge(order, life, declarations)
  forgetMainsNoPrNeeds(order)
}

export function foldOrder(order: PrOrder, event: OrderEvent, declarations: OverlapDeclarations): PrOrder {
  order.through = Math.max(order.through, event.id)
  if (event.type === MAIN_ADVANCED) {
    mainAdvanced(order, event, declarations)
    return order
  }
  if (TASK_EVENTS.includes(event.type)) {
    taskMoved(order, event)
    return order
  }
  if (HOLD_EVENTS.includes(event.type)) {
    holdMoved(order, event)
    return order
  }
  if (event.type === CONTENTION_SUSPENDED) {
    contentionSuspended(order, event)
    return order
  }
  const pr = event.pr ?? prNumberOf(event.payload.pr)
  if (pr === null)
    return order
  if (event.type === PR_OBSERVED)
    observed(order, event, pr, declarations)
  else if (event.type === PR_CLOSED)
    closed(order, pr)
  else if (event.type === PR_OPENED)
    opened(order, event, pr)
  else if (event.type === PR_ORDERED)
    ordered(order, event, pr)
  return order
}

export function foldOrderEvents(events: readonly OrderEvent[], declarations: OverlapDeclarations, order: PrOrder = emptyOrder()): PrOrder {
  for (const event of events)
    foldOrder(order, event, declarations)
  return order
}

function suspensionOf(order: PrOrder, a: number, b: number): SuspendedPair | undefined {
  const [low, high] = a < b ? [a, b] : [b, a]
  return order.suspended.find(pair => pair.prs[0] === low && pair.prs[1] === high)
}

function overlapUnder(order: PrOrder, a: PrPaths, b: PrPaths, declarations: OverlapDeclarations): boolean {
  const suspended = suspensionOf(order, a.pr, b.pr)
  if (suspended === undefined)
    return overlaps(a.paths, b.paths, declarations)
  const contention = suspended.area === null ? [] : declarations.contention.filter(area => area.id !== suspended.area)
  return overlaps(a.paths, b.paths, { ...declarations, contention })
}

function rootOf(parents: Map<number, number>, pr: number): number {
  let root = pr
  while (parents.get(root) !== root)
    root = parents.get(root)!
  return root
}

function groupsUnderSuspension(order: PrOrder, prs: readonly PrPaths[], declarations: OverlapDeclarations): PrGroup[] {
  const ordered = [...prs].sort((a, b) => a.pr - b.pr)
  const parents = new Map(ordered.map(entry => [entry.pr, entry.pr]))
  ordered.forEach((left, at) => ordered.slice(at + 1).forEach((right) => {
    if (overlapUnder(order, left, right, declarations))
      parents.set(rootOf(parents, right.pr), rootOf(parents, left.pr))
  }))
  const members = new Map<number, PrPaths[]>()
  for (const entry of ordered)
    members.set(rootOf(parents, entry.pr), [...members.get(rootOf(parents, entry.pr)) ?? [], entry])
  return [...members.values()].map(group => ({ prs: group.map(entry => entry.pr), modules: modulesOf(group.flatMap(entry => entry.paths), declarations) }))
}

export function orderGroups(order: PrOrder, declarations: OverlapDeclarations, touchesOf: (pr: number) => readonly string[] | null = () => null): PrGroup[] {
  const prs = openLives(order).map(life => ({ pr: life.pr, paths: life.paths ?? touchesOf(life.pr) ?? [] }))
  return order.suspended.length === 0 ? groupsOf(prs, declarations) : groupsUnderSuspension(order, prs, declarations)
}

export function membersOf(order: PrOrder, group: PrGroup): number[] {
  return order.ranks.filter(pr => group.prs.includes(pr) && order.prs.get(pr)?.open === true)
}

export function turnOf(order: PrOrder, group: PrGroup, state: TurnState): number | null {
  const members = membersOf(order, group)
  const ready = members.filter(pr => !state.parked(pr))
  return members.find(state.holds) ?? ready.find(pr => state.yields?.(pr) !== true) ?? ready[0] ?? null
}

export function readyToOrder(order: PrOrder): number[] {
  return openLives(order)
    .filter(life => !order.ranks.includes(life.pr) && life.ci === GREEN_CI && life.verdict === PASS_VERDICT)
    .map(life => life.pr)
    .sort((a, b) => a - b)
}

export interface OrderSlice {
  id: number
  pr: number | null
  card?: number | null
  fields: object
}

export type SliceOf = (type: string, fields: readonly string[], after: number) => OrderSlice[]

export type OrderEventSource = (after: number) => OrderEvent[]

const TASK_FIELDS = ['task_key', 'queue']

export const ORDER_FIELDS: Readonly<Record<string, readonly string[]>> = {
  [PR_OBSERVED]: ['head', 'paths', 'ci', 'verdict_on_head', 'mergeable', 'card_id'],
  [PR_CLOSED]: ['merged'],
  [PR_OPENED]: ['pr'],
  [PR_ORDERED]: ['before', 'by'],
  [MAIN_ADVANCED]: ['paths', 'pathsTruncated', 'ci'],
  [CONTENTION_SUSPENDED]: ['prs', 'area'],
  ...Object.fromEntries([...TASK_QUEUED_AGAIN, TASK_LEASED, ...TASK_ENDED].map(type => [type, TASK_FIELDS])),
  [TASK_FAILED]: [...TASK_FIELDS, 'next'],
  [TASK_EXPIRED]: ['task_key', 'withdraw'],
  [CARD_HELD]: ['takeover'],
  [CARD_RELEASED]: ['takeover'],
}

export function orderEventsFrom(sliceOf: SliceOf): OrderEventSource {
  return after => ORDER_EVENTS
    .flatMap(type => sliceOf(type, ORDER_FIELDS[type]!, after).map(slice => ({ id: slice.id, type, pr: slice.pr, card: slice.card ?? null, payload: slice.fields as Record<string, unknown> })))
    .sort((a, b) => a.id - b.id)
}

export interface GroupWithTurn extends PrGroup {
  turn: number | null
}

export const PARKING_VERDICT = 'changes'

export type TouchesOf = (card: number) => readonly string[] | null

export interface TurnReadings {
  waitingCards: ReadonlySet<number>
  touchesOf: TouchesOf
  yieldingCards?: ReadonlySet<number>
}

export const NO_READINGS: TurnReadings = { waitingCards: new Set(), touchesOf: () => null }

const NO_YIELDING_CARDS: ReadonlySet<number> = new Set()

function tasksOf(order: PrOrder, match: (task: OrderTask) => boolean): OrderTask[] {
  return [...order.tasks.values()].filter(match)
}

export function waitsOnItsOwnWork(order: PrOrder, life: OrderedPr, waitingCards: ReadonlySet<number>): boolean {
  const { card } = life
  return life.verdict === PARKING_VERDICT
    || (life.ci === RED_CI && order.mainCi !== RED_CI)
    || (card !== null && (order.holds.has(card) || waitingCards.has(card)
      || tasksOf(order, task => task.queue === ANSWER_QUEUE && task.card === card).length > 0))
}

export function turnStateOf(order: PrOrder, waitingCards: ReadonlySet<number>, yieldingCards: ReadonlySet<number> = NO_YIELDING_CARDS): TurnState {
  return {
    yields: (pr) => {
      const card = order.prs.get(pr)?.card ?? null
      return card !== null && yieldingCards.has(card)
    },
    parked: (pr) => {
      const life = order.prs.get(pr)
      return life === undefined || waitsOnItsOwnWork(order, life, waitingCards)
    },
    holds: pr => tasksOf(order, task => task.pr === pr && task.state === LEASED_TASK && TURN_QUEUES.includes(task.queue)).length > 0,
  }
}

function touchesOfPr(order: PrOrder, touchesOf: TouchesOf): (pr: number) => readonly string[] | null {
  return (pr) => {
    const card = order.prs.get(pr)?.card ?? null
    return card === null ? null : touchesOf(card)
  }
}

export function groupsWithTurn(order: PrOrder, declarations: OverlapDeclarations, readings: TurnReadings = NO_READINGS): GroupWithTurn[] {
  const state = turnStateOf(order, readings.waitingCards, readings.yieldingCards)
  return orderGroups(order, declarations, touchesOfPr(order, readings.touchesOf)).map(group => ({ ...group, turn: turnOf(order, group, state) }))
}

export interface OpenWaitOfACard {
  card: number | null
  need: string
}

export type OpenWaits = () => readonly OpenWaitOfACard[]

function cardsWithOpenOwnerWait(waits: readonly OpenWaitOfACard[], need: string): Set<number> {
  return new Set(waits.flatMap(wait => wait.card === null || wait.need !== need ? [] : [wait.card]))
}

export function waitingCardsOf(waits: readonly OpenWaitOfACard[]): Set<number> {
  return cardsWithOpenOwnerWait(waits, OWNER_QUESTION)
}

export function yieldingCardsOf(waits: readonly OpenWaitOfACard[]): Set<number> {
  return cardsWithOpenOwnerWait(waits, OWNER_MERGE)
}

export function recordGroups(bus: OrderBus, db: DatabaseSync, ts: string, order: PrOrder, groups: readonly GroupWithTurn[]): boolean {
  const payload = { groups: groups.map(({ prs, modules, turn }) => ({ prs, modules, turn })), ...order.counted, needUpdate: [...order.needsUpdate].sort((a, b) => a - b) }
  return bus.appendEvent(db, {
    ts,
    type: PR_GROUPS,
    actor: ORDER_ACTOR,
    cardId: null,
    pr: null,
    head: null,
    dedupeKey: `${PR_GROUPS}:${order.through}:${JSON.stringify(payload)}`,
    payload: declaredPayload(PR_GROUPS, payload),
    legacy: false,
  })
}

export function recordMove(bus: OrderBus, db: DatabaseSync, ts: string, actor: string, request: number, pr: number, before: number | null): boolean {
  return bus.appendEvent(db, {
    ts,
    type: PR_ORDERED,
    actor,
    cardId: null,
    pr,
    head: null,
    dedupeKey: `${PR_ORDERED}:move:request-${request}`,
    payload: declaredPayload(PR_ORDERED, before === null ? { by: WINDOW_ORDERS } : { by: WINDOW_ORDERS, before }),
    legacy: false,
  })
}

export function recordSuspension(bus: OrderBus, db: DatabaseSync, ts: string, actor: string, request: number, prs: readonly [number, number], area: string | null): boolean {
  return bus.appendEvent(db, {
    ts,
    type: CONTENTION_SUSPENDED,
    actor,
    cardId: null,
    pr: null,
    head: null,
    dedupeKey: `${CONTENTION_SUSPENDED}:request-${request}`,
    payload: declaredPayload(CONTENTION_SUSPENDED, { prs: [...prs].sort((a, b) => a - b), area, request }),
    legacy: false,
  })
}

export function readOrder(events: OrderEventSource, declarations: OverlapDeclarations): PrOrder {
  return foldOrderEvents(events(0), declarations)
}

export function orderedKey(pr: number, life: number): string {
  return `${PR_ORDERED}:${pr}:${life}`
}

export function recordOrdered(bus: OrderBus, db: DatabaseSync, ts: string, order: PrOrder): number[] {
  return readyToOrder(order).filter(pr => bus.appendEvent(db, {
    ts,
    type: PR_ORDERED,
    actor: ORDER_ACTOR,
    cardId: null,
    pr,
    head: null,
    dedupeKey: orderedKey(pr, order.prs.get(pr)!.life),
    payload: declaredPayload(PR_ORDERED, { by: BUS_ORDERS }),
    legacy: false,
  }))
}

export class PrOrderTick {
  private readonly order = emptyOrder()
  private shown: ShadowCounts = { needsUpdate: 0, needsVerification: 0 }
  private recorded: string | null = null
  private read: OverlapDeclarations | null = null

  constructor(
    private readonly bus: OrderBus,
    private readonly db: DatabaseSync,
    private readonly events: OrderEventSource,
    private readonly now: () => string,
    private readonly declarations: () => OverlapDeclarations,
    private readonly prefix: string,
    private readonly openWaits: OpenWaits,
    private readonly touchesOf: TouchesOf = () => null,
  ) {}

  step(): string[] {
    try {
      const events = this.events(this.order.through)
      const declarations = events.length > 0 || this.read === null ? this.declarations() : this.read
      this.read = declarations
      foldOrderEvents(events, declarations, this.order)
      const lines = recordOrdered(this.bus, this.db, this.now(), this.order).map(pr => `${this.prefix}PR #${pr} reached pass + green: ${PR_ORDERED} puts it at the tail of its group's order`)
      if (lines.length > 0)
        foldOrderEvents(this.events(this.order.through), declarations, this.order)
      this.recordGroups(declarations)
      return [...lines, ...this.shadowLine()]
    }
    catch (error) {
      return [`${this.prefix}folding ${PR_ORDERED} failed: ${error instanceof Error ? error.message : String(error)}; retried on the next tick`]
    }
  }

  private recordGroups(declarations: OverlapDeclarations): void {
    const waits = this.openWaits()
    const groups = groupsWithTurn(this.order, declarations, { waitingCards: waitingCardsOf(waits), touchesOf: this.touchesOf, yieldingCards: yieldingCardsOf(waits) })
    const reading = JSON.stringify({ groups, counted: this.order.counted, needUpdate: [...this.order.needsUpdate].sort((a, b) => a - b) })
    if (reading === this.recorded)
      return
    recordGroups(this.bus, this.db, this.now(), this.order, groups)
    this.recorded = reading
  }

  private shadowLine(): string[] {
    const { counted } = this.order
    if (counted.needsUpdate === this.shown.needsUpdate && counted.needsVerification === this.shown.needsVerification)
      return []
    this.shown = { ...counted }
    return [`${this.prefix}needsUpdate counted ${counted.needsUpdate}, which update and merge act on; needsVerification counted ${counted.needsVerification}, in shadow: nothing acts on it yet`]
  }
}

export function prOrderTickAt(bus: OrderBus, db: DatabaseSync, root: string, prefix: string, events: OrderEventSource, openWaits: OpenWaits, touchesOf: TouchesOf): PrOrderTick {
  return new PrOrderTick(bus, db, events, () => new Date().toISOString(), () => orderDeclarationsAt(root), prefix, openWaits, touchesOf)
}
