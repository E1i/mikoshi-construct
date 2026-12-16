import type { CardBus, CardBusAppend, EitherJournal } from './card-reads.js'
import type { WaitLift } from './stored-event.js'
import { CARD_ADMITTED, CARD_HELD, CARD_RELEASED, CARD_STOPPED, DECISION_RECORDED, OPEN_QUESTION, OUTSIDE_TOUCHES, TASK_FAILED, TASK_REQUEUED, TASK_WITHDRAWN } from './events.js'
import { isWaitLift, QUEUE_ACTOR, QUEUED, WITHDRAWN } from './stored-event.js'

const EITHER_JOURNAL: EitherJournal = 'either'

export const HOLD_RECHECK_MS = 5 * 60_000

export const LIVE_SESSION_IN_THE_TREE = 'live_session_in_the_tree'

const NO_REASON = 'the hold names no reason'

export type SessionStopCode = typeof OUTSIDE_TOUCHES | typeof OPEN_QUESTION

export const SESSION_STOP_CODES: readonly SessionStopCode[] = [OUTSIDE_TOUCHES, OPEN_QUESTION]

export type HoldBus = Pick<CardBus, 'events' | 'closedWaitsOfCard' | 'pathsOutsideTheBody' | 'tasksOfCard' | 'tasksOfQueue' | 'append' | 'appendTask' | 'generationOfKey'>

export type HoldReads = Omit<HoldBus, 'append' | 'appendTask' | 'generationOfKey'>

export interface SessionStop {
  code: SessionStopCode
  blocker: string
  paths: string[]
}

export function outsideTouchesLift(paths: readonly string[]): WaitLift {
  return { on: ['touches-cover'], paths: [...paths] }
}

export function untilMergedLift(card: number): WaitLift {
  return { on: ['card-merged'], card }
}

export function outsideTouchesReason(stop: number, paths: readonly string[]): string {
  return `${OUTSIDE_TOUCHES}: its session stopped at ${stop} on paths outside its touches: ${paths.join(', ')}`
}

export interface StopRow {
  id: number
  card: number | null
  fields: { readonly code?: unknown, readonly paths?: unknown }
}

function namedPaths(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((each): each is string => typeof each === 'string') : []
}

function decidedOnTheCardSince(bus: HoldReads, cardId: number, stop: number): boolean {
  return bus.events({ types: [DECISION_RECORDED], since: stop }).some(decided => Array.isArray(decided.data?.scope) && decided.data.scope.includes(cardId))
}

const WIDEN_ANSWER = /^\P{L}*widen\b/iu

export function isWidenAnswer(answer: string | null): boolean {
  return answer !== null && WIDEN_ANSWER.test(answer)
}

function ownerAnsweredSince(bus: HoldReads, cardId: number, stop: number): boolean {
  if (decidedOnTheCardSince(bus, cardId, stop))
    return true
  const closes = bus.closedWaitsOfCard(cardId).filter(wait => wait.event_id > stop && wait.type !== CARD_ADMITTED)
  if (closes.length === 0)
    return false
  const widens = new Set(bus.events({ ids: closes.map(wait => wait.event_id), legacy: EITHER_JOURNAL })
    .filter(close => isWidenAnswer(typeof close.data?.answer === 'string' ? close.data.answer : null))
    .map(close => close.id))
  return closes.some(wait => !widens.has(wait.event_id))
}

export function pathsStillOutsideOn(bus: HoldReads, cardId: number, stop: number, paths: readonly string[]): string[] {
  const uncovered = bus.pathsOutsideTheBody(cardId, paths.join('\n'))
  return uncovered.length === 0 || ownerAnsweredSince(bus, cardId, stop) ? [] : uncovered
}

export function outsideTouchesStopsOn(bus: HoldReads, stops: readonly StopRow[]): Map<number, string> {
  const latest = new Map<number, StopRow>()
  for (const stop of [...stops].sort((a, b) => a.id - b.id)) {
    if (stop.card !== null)
      latest.set(stop.card, stop)
  }
  return new Map([...latest].flatMap(([card, stop]) => {
    const missed = stop.fields.code === OUTSIDE_TOUCHES ? pathsStillOutsideOn(bus, card, stop.id, namedPaths(stop.fields.paths)) : []
    return missed.length > 0 ? [[card, outsideTouchesReason(stop.id, missed)] as const] : []
  }))
}

function unnamedHoldReason(bus: HoldReads, cardId: number): string {
  const stops = bus.events({ card: cardId, types: [CARD_STOPPED] }).map(({ id, data }) => ({ id: Number(id), card: cardId, fields: { code: data?.code, paths: data?.paths } }))
  return outsideTouchesStopsOn(bus, stops).get(cardId) ?? NO_REASON
}

export function sessionStopOf(questions: readonly string[], outsideTheTouches: (text: string) => string[]): SessionStop | null {
  if (questions.length === 0)
    return null
  const paths = outsideTheTouches(questions.join('\n'))
  return { code: paths.length > 0 ? OUTSIDE_TOUCHES : OPEN_QUESTION, blocker: questions.join('; '), paths }
}

export function holdRecheckAt(now: Date): string {
  return new Date(now.getTime() + HOLD_RECHECK_MS).toISOString()
}

export interface QueueTaskRow {
  task_key: string
  queue: string
  card_id: number
  pr: number | null
  head: string | null
  state: string
}

const ANSWER_QUEUE = 'answer'

const HELD_FOR_OWNER = 'held_for_owner'
const HOLD_EVENTS = [CARD_HELD, CARD_RELEASED]
const WITHDRAWN_BY_A_HOLD = `${TASK_WITHDRAWN}:${CARD_HELD}:`

export interface HoldLayer {
  id: number
  reason: string
}

export interface HoldLayers {
  owner: HoldLayer | null
  takeover: HoldLayer | null
  opened: number | null
}

type HoldTask = ReturnType<HoldBus['tasksOfCard']>[number]

function withdrawnForTheOwner(bus: HoldReads, opened: number, eventIds: readonly number[]): Set<number> {
  const withdrawals = bus.events({ types: [TASK_FAILED], since: opened, ids: eventIds, legacy: EITHER_JOURNAL })
  return new Set(withdrawals.filter(withdrawal => withdrawal.data?.reason === HELD_FOR_OWNER).map(withdrawal => withdrawal.id))
}

function answersWithdrawnSince(bus: HoldReads, cardId: number, opened: number): QueueTaskRow[] {
  const rows = bus.tasksOfCard(cardId, { queue: ANSWER_QUEUE, state: WITHDRAWN, after: opened }).sort((a, b) => a.task_key < b.task_key ? -1 : a.task_key > b.task_key ? 1 : 0)
  const withdrawn = withdrawnForTheOwner(bus, opened, rows.map(row => row.event_id))
  return rows.filter(row => withdrawn.has(row.event_id)).map(row => ({ task_key: row.task_key, queue: ANSWER_QUEUE, card_id: row.card_id, pr: row.pr, head: row.head, state: row.state }))
}

function latestLayerOf(layers: HoldLayers): 'owner' | 'takeover' | null {
  if (layers.owner === null)
    return layers.takeover === null ? null : 'takeover'
  return layers.takeover === null || layers.owner.id > layers.takeover.id ? 'owner' : 'takeover'
}

export function holdLayersOn(bus: HoldReads, cardId: number): HoldLayers {
  const layers: HoldLayers = { owner: null, takeover: null, opened: null }
  for (const { id, type, data } of bus.events({ card: cardId, types: HOLD_EVENTS })) {
    const row = { id, reason: data?.reason, takeover: data?.takeover ?? null }
    if (type === CARD_RELEASED) {
      const latest = latestLayerOf(layers)
      if (latest !== null)
        layers[latest] = null
      if (latestLayerOf(layers) === null)
        layers.opened = null
      continue
    }
    const kind = row.takeover === null ? 'owner' : 'takeover'
    const reason = typeof row.reason === 'string' && row.reason !== '' ? row.reason : unnamedHoldReason(bus, cardId)
    layers[kind] = { id: layers[kind]?.id ?? Number(row.id), reason }
    layers.opened ??= Number(row.id)
  }
  return layers
}

export function holderOf(layers: HoldLayers): string | null {
  const latest = latestLayerOf(layers)
  return latest === null ? null : latest === 'owner' ? 'the owner' : 'the window'
}

function queueRowOf(row: HoldTask): QueueTaskRow {
  return { task_key: row.task_key, queue: row.queue, card_id: row.card_id, pr: row.pr, head: row.head, state: row.state }
}

function generationOf(bus: HoldBus, row: HoldTask): { generation?: string } {
  const generation = bus.generationOfKey(row.task_key, { queue: row.queue, cardId: row.card_id })
  return generation === undefined ? {} : { generation }
}

function withdrawnByAHold(bus: HoldBus, ts: string, rows: readonly HoldTask[], mark: (row: HoldTask) => string): string[] {
  for (const row of rows) {
    const event: CardBusAppend = { ts, type: TASK_WITHDRAWN, actor: QUEUE_ACTOR, cardId: row.card_id, pr: row.pr, head: row.head, dedupeKey: `${WITHDRAWN_BY_A_HOLD}${mark(row)}:${row.task_key}`, payload: { task_key: row.task_key, queue: row.queue, ...generationOf(bus, row) }, legacy: false }
    bus.appendTask(event)
  }
  return rows.map(row => row.task_key)
}

export function withdrawQueuedTasksOfHeldCardOn(bus: HoldBus, ts: string, cardId: number, request: number): string[] {
  return withdrawnByAHold(bus, ts, bus.tasksOfCard(cardId, { state: QUEUED }), () => `request-${request}`)
}

const LAUNCH_QUEUE = 'launch'
const OWNER_GENERATION = 'owner-'

function isOwnerTask(bus: HoldBus, row: HoldTask): boolean {
  return generationOf(bus, row).generation?.startsWith(OWNER_GENERATION) === true
}

export function withdrawLaunchTasksOfHeldCardsOn(bus: HoldBus, ts: string): string[] {
  const queued = bus.tasksOfQueue(LAUNCH_QUEUE).filter(row => row.state === QUEUED && !isOwnerTask(bus, row))
  const openedOf = new Map(queued.map(row => [row.task_key, holdLayersOn(bus, row.card_id).opened]))
  const held = queued.filter(row => openedOf.get(row.task_key) !== null)
  return withdrawnByAHold(bus, ts, held, row => `hold-${openedOf.get(row.task_key)}:event-${row.event_id}`)
}

function queuedTasksWithdrawnSince(bus: HoldReads, cardId: number, opened: number): QueueTaskRow[] {
  const rows = bus.tasksOfCard(cardId, { state: WITHDRAWN, after: opened })
  const byAHold = new Set(bus.events({ types: [TASK_WITHDRAWN], ids: rows.map(row => row.event_id), legacy: EITHER_JOURNAL })
    .filter(event => event.dedupe_key.startsWith(WITHDRAWN_BY_A_HOLD))
    .map(event => event.id))
  return rows.filter(row => byAHold.has(row.event_id)).map(queueRowOf)
}

export function answersWithdrawnByAClosedHoldOn(bus: HoldReads, cardId: number, opened: number | null): QueueTaskRow[] {
  if (opened === null || holderOf(holdLayersOn(bus, cardId)) !== null)
    return []
  return [...answersWithdrawnSince(bus, cardId, opened), ...queuedTasksWithdrawnSince(bus, cardId, opened)]
}

export interface HoldRelease {
  dedupeKey: string
  reason: string | null
  request: number | null
  after: string
}

export function releaseHoldAndQueueAgainOn(bus: HoldBus, ts: string, cardId: number, release: HoldRelease): { released: boolean, requeued: string[] } {
  const opened = holdLayersOn(bus, cardId).opened
  const { request, reason } = release
  const released = bus.append({ ts, type: CARD_RELEASED, actor: QUEUE_ACTOR, cardId, pr: null, head: null, dedupeKey: release.dedupeKey, payload: { ...(request === null ? {} : { request }), ...(reason === null ? {} : { reason }) }, legacy: false })
  const again = answersWithdrawnByAClosedHoldOn(bus, cardId, opened)
  again.forEach(task => queueAgainOn(bus, ts, task, release.request, release.after))
  return { released, requeued: again.map(task => task.task_key) }
}

export interface LiftableHold {
  event: number
  card: number
  lift?: WaitLift
  ended?: string
}

const ISO_TIME_WITH_ZONE = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(Z|([+-])(\d{2}):(\d{2}))$/
const MINUTE_MS = 60_000

function zoneOffsetMs(match: RegExpExecArray): number {
  const [,,, sign, hours, minutes] = match
  if (sign === undefined)
    return 0
  return (sign === '-' ? -1 : 1) * (Number(hours) * 60 + Number(minutes)) * MINUTE_MS
}

export function holdEndOf(value: unknown): string | null {
  const match = typeof value === 'string' ? ISO_TIME_WITH_ZONE.exec(value) : null
  if (match === null)
    return null
  const at = Date.parse(value as string)
  if (!Number.isFinite(at))
    return null
  const asWritten = new Date(at + zoneOffsetMs(match)).toISOString().slice(0, match[1]!.length)
  return asWritten === match[1] ? new Date(at).toISOString() : null
}

export type HeldLift = Partial<WaitLift> & { until?: string }

export function heldLiftOf(untilMerged: number | null, until: string | null = null): { lift?: HeldLift } {
  const lift: HeldLift = { ...(untilMerged === null ? {} : untilMergedLift(untilMerged)), ...(until === null ? {} : { until }) }
  return Object.keys(lift).length === 0 ? {} : { lift }
}

function declaredCardMergedLift(lift: unknown): WaitLift | null {
  if (!isWaitLift(lift) || !lift.on.includes('card-merged') || typeof lift.card !== 'number')
    return null
  return { on: lift.on, card: lift.card }
}

function endPassed(lift: unknown, now: Date): string | null {
  const end = typeof lift === 'object' && lift !== null ? holdEndOf((lift as HeldLift).until) : null
  return end !== null && Date.parse(end) <= now.getTime() ? end : null
}

export function liftableHoldsOn(bus: HoldReads, now: Date): LiftableHold[] {
  const latest = new Map<number, { id: number, type: string, data: Record<string, unknown> | null }>()
  for (const row of bus.events({ types: HOLD_EVENTS })) {
    if (row.card_id !== null)
      latest.set(row.card_id, { id: row.id, type: row.type, data: row.data })
  }
  return [...latest].flatMap(([card, row]) => {
    if (row.type !== CARD_HELD || (row.data?.takeover ?? null) !== null)
      return []
    const lift = declaredCardMergedLift(row.data?.lift)
    const ended = endPassed(row.data?.lift, now)
    return lift === null && ended === null ? [] : [{ event: row.id, card, ...(lift === null ? {} : { lift }), ...(ended === null ? {} : { ended }) }]
  })
}

export function endedHoldAnswer(ended: string): string {
  return `lifted: its end time ${ended} has passed`
}

export type HoldLiftAnswer = (hold: LiftableHold) => string | null

export type HoldLiftScope = (run: () => { released: boolean, requeued: string[] }) => { released: boolean, requeued: string[] }

export function liftHoldsOn(bus: HoldBus, ts: string, now: Date, answerOf: HoldLiftAnswer, within: HoldLiftScope): string[] {
  return liftableHoldsOn(bus, now).flatMap((hold) => {
    const answer = hold.ended === undefined ? answerOf(hold) : endedHoldAnswer(hold.ended)
    if (answer === null)
      return []
    const after = `lift-${hold.event}`
    const { released, requeued } = within(() => releaseHoldAndQueueAgainOn(bus, ts, hold.card, { dedupeKey: `${CARD_RELEASED}:${after}`, reason: answer, request: null, after }))
    return released ? [`hold ${hold.event} #${hold.card} ${answer}${requeued.length === 0 ? '' : `; queued again: ${requeued.join(', ')}`}`] : []
  })
}

const UNTIL_A_CARD_MERGES = /\buntil\s+#(\d+)\s+(?:merges|is merged|has merged)\b/i
const UNTIL_A_TIME = /\buntil\s+(\d{4}-\d{2}-\d{2}(?:[T\s]\d{1,2}:\d{2}(?::\d{2})?)?|\d{1,2}:\d{2}\b)/i
const UNTIL_FLAG = '--until <ISO time with its zone, as 2026-12-06T22:00+07:00>'

export interface HoldAsked {
  type: string
  cardId: number
  reason: string | null
  untilMerged: number | null
  until: unknown
}

export function holdRefusalOf(asked: HoldAsked): string | null {
  const { type, cardId, reason, untilMerged, until } = asked
  if (type !== CARD_HELD)
    return null
  const end = holdEndOf(until)
  if (until !== undefined && end === null)
    return `hold #${cardId} names an end time that is not an ISO time with its zone: ${String(until)}; hold again with ${UNTIL_FLAG}`
  const merge = reason === null || untilMerged !== null ? null : UNTIL_A_CARD_MERGES.exec(reason)
  if (merge !== null)
    return `hold #${cardId} names until #${merge[1]} merges only in its reason, and nothing lifts a reason; hold again with --until-merged #${merge[1]}`
  const time = reason === null || end !== null ? null : UNTIL_A_TIME.exec(reason)
  return time === null ? null : `hold #${cardId} names its end time ${time[1]} only in its reason, and nothing lifts a reason; hold again with ${UNTIL_FLAG}`
}

export function holdThatStaysOn(bus: HoldReads, cardId: number): string | null {
  const holder = holderOf(holdLayersOn(bus, cardId))
  return holder === null ? null : `; queued nothing: ${cardHoldOn(bus, cardId)}; the answer resumes when ${holder} releases it`
}

export function ownerHoldGroundOn(bus: HoldReads, cardId: number): { named: string } | null {
  const { owner } = holdLayersOn(bus, cardId)
  return owner === null ? null : { named: `the owner holds it: ${owner.reason}` }
}

export function cardHoldOn(bus: HoldReads, cardId: number): string | null {
  const { owner, takeover } = holdLayersOn(bus, cardId)
  if (takeover !== null)
    return `card #${cardId} is taken over by the window: ${takeover.reason}${owner === null ? '' : ` (held for the owner: ${owner.reason})`}`
  return owner === null ? null : `card #${cardId} is held for the owner: ${owner.reason}`
}

export function queueAgainOn(bus: HoldBus, ts: string, task: QueueTaskRow, request: number | null, after: string): void {
  const plain = { queue: task.queue, cardId: task.card_id, pr: task.pr ?? undefined, head: task.head ?? undefined }
  const generation = bus.generationOfKey(task.task_key, plain)
  bus.appendTask({ ts, type: TASK_REQUEUED, actor: QUEUE_ACTOR, cardId: task.card_id, pr: task.pr, head: task.head, dedupeKey: `${TASK_REQUEUED}:${task.task_key}:${after}`, payload: { task_key: task.task_key, queue: task.queue, ...(generation === undefined ? {} : { generation }), ...(request === null ? {} : { request }) }, legacy: false })
}
