import type { DatabaseSync } from 'node:sqlite'
import type { BusContract, BusEventRow, BusEventsOf, BusEventsWhere, BusInTransaction, BusOpenOwnerWait, BusStoredTask, BusWaitAsk, BusWaitLiftKind } from '../core/bus-contract.js'
import type { HoldBus } from '../core/card-hold.js'
import type { CardReads } from '../core/card-reads.js'
import type { EventReads, Shape } from './expected-time.js'
import type { CardDecision, DeadEndMove, RouteNode } from './route-table.js'
import { isBackfill } from '../core/backfill-source.js'
import { deadEndQuestion } from '../core/bus-questions.js'
import { CLOSED_CARD, DEFERRED_CARD, DROPPED_CARD, MERGED_CARD, QUEUED_CARD, STOPPED_CARD } from '../core/card-automaton.js'
import { holderOf, holdLayersOn } from '../core/card-hold.js'
import { BOARD_ALARM, CARD_ADMITTED, CARD_ANSWERED, CARD_CONTINUED, CARD_HELD, CARD_RELEASED, CARD_STARTED, CARD_STOPPED, declaredPart, OWNER_WAIT_CLOSED, OWNER_WAIT_OPENED, REJECTED, REQUEST_DONE, REQUEST_REFUSED, REVIEW_RECORDED, TASK_REQUEUED, WINDOW_REQUEST } from '../core/events.js'
import * as prs from '../core/pr-readings.js'
import { QUEUE_ACTOR, QUEUED } from '../core/stored-event.js'
import { cardDecisionCommand } from '../policy/shards.js'
import { expectedMinutes, RoundMeasures } from './expected-time.js'
import { requeuableKeyOf } from './requeuable-key.js'
import { DEAD_END, deadEndMoveOf } from './route-table.js'

const OWNER_DECISION = 'owner'
const AUTO_DECISION = 'auto'

export { DEAD_END } from './route-table.js'
export const DEAD_END_ACTOR = 'worker:supervisor:dead-ends'
export const UNMEASURED_ROUND_MINUTES = 60
const MINUTE_MS = 60_000
const RAISED_TYPES = [BOARD_ALARM, OWNER_WAIT_OPENED] as const
export const DEAD_END_LIFTS: readonly BusWaitLiftKind[] = ['passed-on-head', 'new-head', 'amend', 'decision', 'pr-merged']
const WINDOW_ACTIONS: readonly string[] = [CARD_RELEASED, CARD_HELD, TASK_REQUEUED]
const REQUEST_TRAIL: readonly string[] = [WINDOW_REQUEST, REQUEST_DONE, REQUEST_REFUSED]
const NOT_A_MOVE_OF_THE_CARD: readonly string[] = [...RAISED_TYPES, OWNER_WAIT_CLOSED, REJECTED, ...WINDOW_ACTIONS, ...REQUEST_TRAIL]

export const HELD_ELSEWHERE_STATES: readonly string[] = [MERGED_CARD, CLOSED_CARD, DROPPED_CARD, QUEUED_CARD, DEFERRED_CARD]
export const ANSWERED_ADMISSION = 'answered'
const CARD_TURNS = [CARD_STOPPED, CARD_STARTED, CARD_CONTINUED, CARD_ANSWERED, CARD_ADMITTED]

export interface AnsweredRelaunch {
  card: number
  stop: number
  admitted: Record<string, unknown>
}

export type Selecting = (card: number, ts: string) => readonly string[]

export interface UnheldCard {
  card: number
  state: string
  pr: number | null
  lastEvent: LastEvent
}

export interface DeadEndBus {
  appendEvent: BusContract['appendEvent']
  inTransaction: BusInTransaction
  byId: BusContract['byId']
  events: BusEventsOf
  ofCard: (db: DatabaseSync, card: number, query?: Omit<BusEventsWhere, 'card'>) => BusEventRow[]
  currentHeadOf: (db: DatabaseSync, pr: number) => string | null
  liftHeldAtOpen: (db: DatabaseSync, ask: Pick<BusWaitAsk, 'lift' | 'pr'>) => BusWaitLiftKind | null
  openOwnerWait: BusOpenOwnerWait
  tasksOfCard: (db: DatabaseSync, card: number) => BusStoredTask[]
  cards: (db: DatabaseSync) => Pick<CardReads, 'closedWaitIds' | 'openOwnerWaits'>
  ownerWaitsReduced: <T>(db: DatabaseSync, read: () => T) => { rows: T, behind: unknown }
  leased: string
  read: EventReads['read']
}

export interface DeadEndEvents {
  bus: DeadEndBus
  lastStopReason: (card: number) => string | null
  cardsOfUnclosedOwnerWaits: () => readonly number[]
  cardsNobodyHolds: (heldElsewhere: readonly string[], ignoredActor: string) => readonly UnheldCard[]
  latestTaskKey: (card: number) => string | null
  routedByADecision: (card: number) => boolean
  unmergedDependencies: (card: number) => readonly number[]
  holds: HoldBus
}

export interface StoppedCardFacts {
  openPr: number | null
  waits: readonly { closed: boolean, byTheOwner: boolean }[]
}

export type RelaunchesOnItsAnswer = (stopped: StoppedCardFacts) => boolean

export interface DeadEndParts {
  selecting: Selecting
  events: DeadEndEvents
  relaunchesOnItsAnswer: RelaunchesOnItsAnswer
}

interface LastEvent {
  id: number
  type: string
  ts: string
}

export interface DeadEnd {
  card: number
  pr: number | null
  state: string
  condition: string | null
  lastEvent: LastEvent
  idleMinutes: number
  roundMinutes: number
  shape: Shape
  movers: readonly string[]
  reason: string
}

export function stateNamed(end: Pick<DeadEnd, 'state' | 'condition'>): string {
  return end.condition === null ? end.state : `${end.state} (${end.condition})`
}

export function deadEndReason(end: Omit<DeadEnd, 'reason' | 'movers'>, movers: readonly string[]): string {
  const named = stateNamed(end)
  const why = movers.length === 0
    ? `no node's queue candidates select #${end.card} as a ${named} card`
    : `the candidates of ${movers.join(', ')} select #${end.card} as a ${named} card, and none of them holds a live or queued task for it, nor is an owner wait open on it`
  return `dead end: card #${end.card} is ${named}, last event ${end.lastEvent.type} #${end.lastEvent.id} ${end.idleMinutes} min ago, past its round time of ${end.roundMinutes} min for ${end.shape.size}/${end.shape.contour}; ${why}`
}

export function deadEndWaitText(end: DeadEnd): string {
  return `card #${end.card} is at a dead end in state ${stateNamed(end)}: ${end.reason}. Give it its route with an owner move, or decide which node moves a ${stateNamed(end)} card`
}

export function brokenRouteLine(node: RouteNode): string {
  return `; the route table sends it to ${node}, so the alarm names a broken route of ${node} and asks the owner nothing`
}

export function deadEndWaitAsk(card: number, pr: number | null, text: string): BusWaitAsk {
  return { need: 'decision', question: deadEndQuestion(card, pr, text), command: cardDecisionCommand(card), card, ...(pr === null ? {} : { pr }) }
}

export class DeadEnds {
  private readonly measures: RoundMeasures

  constructor(private readonly db: DatabaseSync, private readonly clock: () => Date, private readonly parts: DeadEndParts) {
    this.measures = new RoundMeasures(parts.events.bus, db)
  }

  private get bus(): DeadEndBus {
    return this.parts.events.bus
  }

  found(): DeadEnd[] {
    const at = this.clock()
    const now = at.getTime()
    const held = this.cardsUnderAnOpenOwnerWait()
    const unheld = this.parts.events.cardsNobodyHolds(HELD_ELSEWHERE_STATES, DEAD_END_ACTOR)
      .filter(card => !held.has(card.card) && !this.waitsOnItsLift(card) && !this.lastMoveIsItsOwnRejectedRaise(card) && !this.windowCarriesAnOwnerAnswer(card))
    if (unheld.length === 0)
      return []
    const samples = this.measures.samples()
    return unheld.flatMap((card) => {
      const { lastEvent } = card
      const shape = this.measures.shapeOfCard(card.card)
      const measured = [expectedMinutes(samples, 'answer', shape), expectedMinutes(samples, 'review', shape)].filter(minutes => minutes !== null)
      const roundMinutes = measured.length === 0 ? UNMEASURED_ROUND_MINUTES : Math.max(...measured)
      const idleMinutes = Math.floor((now - Date.parse(lastEvent.ts)) / MINUTE_MS)
      if (idleMinutes <= roundMinutes)
        return []
      const condition = this.stopReasonOf(card)
      const end = { card: card.card, pr: card.pr, state: card.state, condition, lastEvent, idleMinutes, roundMinutes, shape }
      const movers = this.parts.selecting(card.card, at.toISOString())
      return [{ ...end, movers, reason: deadEndReason(end, movers) }]
    })
  }

  relaunches(): AnsweredRelaunch[] {
    return this.parts.events.cardsNobodyHolds(HELD_ELSEWHERE_STATES, DEAD_END_ACTOR).flatMap((card) => {
      const relaunch = this.answeredRelaunchOf(card)
      return relaunch === null ? [] : [relaunch]
    })
  }

  step(): string[] {
    const ts = this.clock().toISOString()
    return [...this.relaunched(ts), ...this.found().flatMap(end => this.bus.inTransaction(this.db, () => {
      const taskKey = this.requeuableKeyOf(end) ?? this.parts.events.latestTaskKey(end.card)
      const payload = taskKey === null ? { reason: end.reason, detail: DEAD_END } : { reason: end.reason, detail: DEAD_END, task_key: taskKey }
      const raised = this.bus.appendEvent(this.db, { ts, type: BOARD_ALARM, actor: DEAD_END_ACTOR, cardId: end.card, pr: end.pr, head: null, dedupeKey: `${BOARD_ALARM}:${DEAD_END}:${end.card}:${end.lastEvent.id}`, payload, legacy: false })
      if (!raised)
        return []
      const { routed, asksTheOwner } = this.moveOf(end)
      const wait = asksTheOwner ? this.ownerWaitOf(end, ts) : null
      return [`${BOARD_ALARM} #${end.card} ${end.reason}${routed === null ? '' : brokenRouteLine(routed)}${wait === null ? '' : `; owner wait ${wait}`}`]
    }))]
  }

  private moveOf(end: DeadEnd): DeadEndMove {
    return deadEndMoveOf({ state: end.state, condition: end.condition, lastEvent: { type: end.lastEvent.type, verdict: this.verdictOf(end.lastEvent) } }, this.decisionOf(end.card))
  }

  private verdictOf(last: LastEvent): string | null {
    if (last.type !== REVIEW_RECORDED)
      return null
    const verdict = this.bus.byId(this.db, last.id)?.data?.verdict
    return typeof verdict === 'string' ? verdict : null
  }

  private decisionOf(card: number): CardDecision {
    const admitted = this.bus.ofCard(this.db, card, { types: [CARD_ADMITTED], newestFirst: true, limit: 1 })[0]
    return admitted?.data?.decision === OWNER_DECISION ? OWNER_DECISION : AUTO_DECISION
  }

  private requeuableKeyOf(end: DeadEnd): string | null {
    const head = end.pr === null ? null : this.bus.currentHeadOf(this.db, end.pr)
    const live: readonly string[] = [QUEUED, this.bus.leased]
    return requeuableKeyOf(this.bus.tasksOfCard(this.db, end.card), { movers: end.movers, pr: end.pr, head }, task => !live.includes(task.state))
  }

  private relaunched(ts: string): string[] {
    return this.relaunches().flatMap(({ card, stop, admitted }) => this.bus.inTransaction(this.db, () => {
      const admission = `${ANSWERED_ADMISSION}:${stop}`
      const payload = { ...declaredPart(CARD_ADMITTED, admitted), admission }
      const readmitted = this.bus.appendEvent(this.db, { ts, type: CARD_ADMITTED, actor: QUEUE_ACTOR, cardId: card, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${admission}`, payload, legacy: false })
      return readmitted ? [`${CARD_ADMITTED} #${card}: the owner answered stop ${stop} and the card has no open pull request, so it is admitted again and launches on its tree`] : []
    }))
  }

  private answeredRelaunchOf(card: UnheldCard): AnsweredRelaunch | null {
    if (card.state !== STOPPED_CARD || this.waitsOnItsLift(card))
      return null
    const stop = this.bus.ofCard(this.db, card.card, { types: CARD_TURNS, newestFirst: true, limit: 1 })[0]
    if (stop?.type !== CARD_STOPPED)
      return null
    const openPr = prs.open(this.db).find(row => row.card_id === card.card)?.pr ?? null
    const admitted = this.bus.ofCard(this.db, card.card, { types: [CARD_ADMITTED], newestFirst: true }).map(row => row.data).find(data => data !== null && !isBackfill(data))
    if (admitted === undefined || admitted === null)
      return null
    return this.parts.relaunchesOnItsAnswer({ openPr, waits: this.waitsAfter(card.card, stop.id) }) ? { card: card.card, stop: stop.id, admitted } : null
  }

  private waitsAfter(card: number, stop: number): StoppedCardFacts['waits'] {
    const reduced = new Set<unknown>(this.cardReads().closedWaitIds())
    const closes = this.bus.events(this.db, { types: [OWNER_WAIT_CLOSED] })
    return this.bus.ofCard(this.db, card, { types: [OWNER_WAIT_OPENED], since: stop }).map((opened) => {
      const own = closes.filter(close => close.data?.id === opened.data?.id)
      return { closed: own.length > 0 || reduced.has(opened.data?.id), byTheOwner: own.some(close => typeof close.data?.request === 'number') }
    })
  }

  private cardReads(): Pick<CardReads, 'closedWaitIds' | 'openOwnerWaits'> {
    return this.bus.cards(this.db)
  }

  private ownerWaitOf(end: DeadEnd, ts: string): string | null {
    if (this.parts.events.routedByADecision(end.card))
      return null
    const standing = this.openDeadEndWaitOf(end.card)
    if (standing !== null)
      return standing
    const head = end.pr === null ? null : this.bus.currentHeadOf(this.db, end.pr)
    const ask = { ...deadEndWaitAsk(end.card, end.pr, deadEndWaitText(end)), lift: { on: DEAD_END_LIFTS, ...(head === null ? {} : { head }) } }
    return this.bus.liftHeldAtOpen(this.db, ask) === null ? this.bus.openOwnerWait(this.db, ts, DEAD_END_ACTOR, ask) : null
  }

  private windowCarriesAnOwnerAnswer(card: UnheldCard): boolean {
    const action = this.bus.ofCard(this.db, card.card, { types: WINDOW_ACTIONS, before: card.lastEvent.id + 1, newestFirst: true, limit: 1 })[0]
    if (action === undefined || !this.onlyTrailBetween(card.card, action.id, card.lastEvent.id + 1, REQUEST_TRAIL))
      return false
    const asked = new Set(this.bus.ofCard(this.db, card.card, { types: [OWNER_WAIT_OPENED] }).map(opened => opened.data?.id))
    const answer = this.bus.events(this.db, { types: [OWNER_WAIT_CLOSED], before: action.id, newestFirst: true }).find(closed => asked.has(closed.data?.id))
    return answer !== undefined && this.onlyTrailBetween(card.card, answer.id, action.id, NOT_A_MOVE_OF_THE_CARD)
  }

  private onlyTrailBetween(card: number, since: number, before: number, trail: readonly string[]): boolean {
    return this.bus.ofCard(this.db, card, { since, before }).every(between => trail.includes(between.type))
  }

  private waitsOnItsLift(card: UnheldCard): boolean {
    const layers = holdLayersOn(this.parts.events.holds, card.card)
    const heldUntil = layers.owner !== null || (card.state === STOPPED_CARD && holderOf(layers) !== null)
    return heldUntil || this.parts.events.unmergedDependencies(card.card).length > 0
  }

  private openDeadEndWaitOf(card: number): string | null {
    const closed = new Set<unknown>([...this.cardReads().closedWaitIds(), ...this.bus.events(this.db, { types: [OWNER_WAIT_CLOSED] }).map(each => each.data?.id)])
    const open = this.bus.ofCard(this.db, card, { types: [OWNER_WAIT_OPENED] }).filter(opened => opened.actor === DEAD_END_ACTOR && !closed.has(opened.data?.id))
    const id = open.at(-1)?.data?.id
    return typeof id === 'string' ? id : null
  }

  private lastMoveIsItsOwnRejectedRaise(card: UnheldCard): boolean {
    if (card.lastEvent.type !== REJECTED)
      return false
    const rejected = this.bus.ofCard(this.db, card.card, { types: [REJECTED], ids: [card.lastEvent.id] })[0]?.data?.event_id
    if (typeof rejected !== 'number')
      return false
    return this.bus.ofCard(this.db, card.card, { types: RAISED_TYPES, ids: [rejected] }).some(raised => raised.actor === DEAD_END_ACTOR)
  }

  private stopReasonOf(card: UnheldCard): string | null {
    return card.state === STOPPED_CARD ? this.parts.events.lastStopReason(card.card) : null
  }

  private cardsUnderAnOpenOwnerWait(): Set<number> {
    const reduced = this.bus.ownerWaitsReduced(this.db, () => this.cardReads().openOwnerWaits())
    const held = new Set(reduced.rows.flatMap(wait => wait.card === null ? [] : [wait.card]))
    if (reduced.behind !== null)
      this.parts.events.cardsOfUnclosedOwnerWaits().forEach(card => held.add(card))
    return held
  }
}
