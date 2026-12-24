import type { DatabaseSync } from 'node:sqlite'
import type { BusEventDraft } from '../../core/bus-contract.js'
import type { CardBusEvent, CardBusEventsQuery, CardReads, EitherJournal } from '../../core/card-reads.js'
import type { EventType, PayloadKey } from '../../core/events.js'
import type { bodyNotFoldedYet, CardAdmissionsPort, ClosedPr, GitHub, HoldBus, LaunchBinding, LaunchReads, OwnerWaitNeed, QueueTaskRow, RoundReads, ShardReads, StoredEvent, WaitLift } from './reach.js'
import type { Executed, RequestPayload, RequestTask, RequestTools } from './request.js'
import * as prs from '../../core/pr-readings.js'
import { startStillOpen } from '../window-session-end.js'
import { CARD_ANSWERED, CARD_CONTINUED, CARD_STARTED, CARD_STOPPED, cardHoldOn, decisionsInForceAt, draftHoldOf, holdLayersOn, PR_OBSERVED, REJECTED, sameDecisionWords, settledCards } from './reach.js'
import { ENDED_CARDS, flagsOf, launchNobodyTookOf, liveTaskOf, messageOf } from './request.js'

export interface PrAsObserved {
  card_id: number | null
  head: string | null
  state: string | null
  event_id: number
  body_sha: string | null
}

export type CardBodiesBus = Parameters<typeof bodyNotFoldedYet>[0]

export const EITHER_JOURNAL: EitherJournal = 'either'

export interface RequestEventsQuery extends CardBusEventsQuery {
  actorPrefix?: string
  present?: readonly string[]
  valid?: boolean
  withHead?: boolean
}

export interface RequestSliceRow<K extends string> {
  id: number
  pr: number | null
  head: string | null
  fields: { readonly [P in K]?: unknown }
}

export interface RequestSlices {
  where: (filter: { card?: number, from?: number }) => RequestSlices
  slice: <T extends EventType, K extends PayloadKey<T>>(type: T, fields: readonly K[]) => RequestSliceRow<K>[]
}

export interface ReviewedBodies {
  prBody: string
  cardBody: string | null
}

export interface RequestedTask {
  queue: 'answer' | 'launch' | 'merge' | 'review'
  cardId: number
  pr?: number
  head?: string
  generation?: string
  cardBody?: string
  prBody?: string
  decision?: number
  input?: ReviewedBodies
}

export interface RequestedWait {
  need: OwnerWaitNeed
  text: string
  request: number
  lift: WaitLift
  command?: string
  card?: number
  pr?: number
}

export interface OpenOwnerStop {
  id: number
  payload: string
}

export interface ArchivedCardEvents {
  state: string
  events: readonly CardBusEvent[]
}

export interface RequestBusReads extends RoundReads, Pick<ShardReads, 'unendedWindowShardRows'> {
  holdsOf: (db: DatabaseSync) => HoldBus
  cardsOf: (db: DatabaseSync) => CardReads
  slicesOf: (db: DatabaseSync) => RequestSlices
  events: (db: DatabaseSync, query?: RequestEventsQuery) => CardBusEvent[]
  latest: (db: DatabaseSync, query: RequestEventsQuery) => CardBusEvent | null
  byId: (db: DatabaseSync, id: number) => CardBusEvent | null
  storedByKey: (db: DatabaseSync, dedupeKey: string) => StoredEvent | undefined
  unanswered: (db: DatabaseSync, type: string, answer: { prefix: string, suffix: string }) => CardBusEvent[]
  cardIdsInEvents: (db: DatabaseSync) => number[]
  archivedCardOf: (db: DatabaseSync, cardId: number) => ArchivedCardEvents | null
  tasksOfCard: (db: DatabaseSync, cardId: number) => RequestTask[]
  taskOf: (db: DatabaseSync, taskKey: string) => RequestTask | null
  cardBodyShaOfCard: (db: DatabaseSync, cardId: number) => string | null
  openOwnerStopOf: (db: DatabaseSync, cardId: number | null) => OpenOwnerStop | undefined
  reviewInputOf: (prBody: string | null, cardBody: string | null) => ReviewedBodies | undefined
  cardTree: (env: NodeJS.ProcessEnv, busPath: string, card: string) => string
  latestAnswerOf: (db: DatabaseSync, cardId: number) => QueueTaskRow & { state: string } | null
  latestTurnIdOf: (db: DatabaseSync, cardId: number) => number | null
  failuresToStop: number
  launch: LaunchReads & LaunchBinding
  windowActor: string
}

export interface RequestOwnerWaits {
  openOwnerWait: (db: DatabaseSync, ts: string, actor: string, wait: RequestedWait) => string
  closeOwnerWait: (db: DatabaseSync, ts: string, actor: string, id: string, answer: string, request: number) => boolean
}

export interface RequestBusWrites {
  open: (busPath: string) => DatabaseSync
  inTransaction: <T>(db: DatabaseSync, work: () => T) => T
  appendEvent: (db: DatabaseSync, event: BusEventDraft) => boolean
  appendedAndReduced: (db: DatabaseSync, event: BusEventDraft) => boolean
  queueTask: (db: DatabaseSync, ts: string, task: RequestedTask) => boolean
  queueTaskWithin: (db: DatabaseSync, ts: string, task: RequestedTask) => boolean
  withdrawLaunchWithin: (db: DatabaseSync, ts: string, task: RequestTask, reason: string) => boolean
  ownerWaits: RequestOwnerWaits
  closedPrEvent: (db: DatabaseSync, ts: string, closed: ClosedPr) => BusEventDraft
  baseWitnesses: NonNullable<CardAdmissionsPort['baseWitnesses']>
  closedPaths: NonNullable<CardAdmissionsPort['closedPaths']>
}

export type WindowRequestBus = RequestBusReads & RequestBusWrites & CardBodiesBus

export const NO_REQUEST_BUS = 'the window request context holds no bus port; the root binds it with windowRequestBus()'

export type RequestExecutor = (context: RequestContext, request: number, payload: RequestPayload) => Executed

const TURNS = [CARD_STOPPED, CARD_ANSWERED, CARD_STARTED]

export interface HeldCard {
  state: string | null
}

export function heldCardIn(cards: CardReads, cardId: number): HeldCard | null {
  const card = cards.cardsAmong([cardId]).get(cardId)
  return card === undefined ? null : { state: card.state }
}

function cardStatesOf(cards: CardReads): Map<string, string> {
  return new Map([...cards.cardsWithAState()].map(([card, state]) => [String(card), state]))
}

export class RequestContext {
  constructor(readonly db: DatabaseSync, readonly clock: () => Date, readonly tools: RequestTools, readonly ownerChannel: string, readonly releaseVersion: () => string | null, readonly repository: string, readonly gitHub: GitHub, readonly bus: WindowRequestBus | null) {}

  get port(): WindowRequestBus {
    if (this.bus === null)
      throw new Error(NO_REQUEST_BUS)
    return this.bus
  }

  get cards(): CardReads {
    return this.port.cardsOf(this.db)
  }

  holds(): HoldBus {
    return this.port.holdsOf(this.db)
  }

  heldCard(cardId: number): HeldCard | null {
    return heldCardIn(this.cards, cardId)
  }

  liveTask(cardId: number): RequestTask | null {
    return liveTaskOf(this.port.tasksOfCard(this.db, cardId))
  }

  launchNobodyTook(cardId: number): RequestTask | null {
    return launchNobodyTookOf(this.port.tasksOfCard(this.db, cardId))
  }

  openOwnerStop(cardId: number | null): OpenOwnerStop | undefined {
    return this.port.openOwnerStopOf(this.db, cardId)
  }

  now(): string {
    return this.clock().toISOString()
  }

  observed(pr: number): PrAsObserved | undefined {
    const recorded = prs.ofPr(this.db, pr)
    if (recorded === null)
      return undefined
    const row = { card_id: recorded.card_id, head: recorded.head, state: recorded.state, event_id: recorded.event_id, body_sha: recorded.body_sha }
    const fresh = this.port.latest(this.db, { types: [PR_OBSERVED], pr, withHead: true })
    if (fresh === null || fresh.id <= row.event_id)
      return row
    const state = fresh.data?.state
    return { ...row, head: fresh.head, state: typeof state === 'string' ? state : row.state }
  }

  actorOf(request: number): string {
    return this.port.byId(this.db, request)?.actor as string
  }

  latestTurn(cardId: number, skipRejectedStarts = false): { id: number, type: string } | undefined {
    const rejected = skipRejectedStarts ? this.rejectedEventsOf(cardId) : new Set<unknown>()
    const turn = this.port.events(this.db, { card: cardId, types: TURNS, newestFirst: true }).find(event => !rejected.has(event.id))
    return turn === undefined ? undefined : { id: turn.id, type: turn.type }
  }

  openSessionOf(cardId: number): number | null {
    const turn = this.latestTurn(cardId, true)
    return (turn?.type === CARD_STARTED || turn?.type === CARD_CONTINUED) && startStillOpen(this.port, this.db, cardId, turn.id) ? turn.id : null
  }

  routeOf(cardId: number, owner = false): string | null {
    const card = this.heldCard(cardId)
    if (ENDED_CARDS.has(card?.state) || (owner && card === null))
      return card === null ? `the bus holds no card #${cardId}; there is nothing to move` : `card #${cardId} is ${card.state}; there is nothing to ${owner ? 'move' : 'take over'}`
    if (owner)
      return null
    const holds = this.holds()
    const layers = holdLayersOn(holds, cardId)
    const hold = layers.owner === null || layers.takeover !== null ? cardHoldOn(holds, cardId) ?? draftHoldOf(this.db, cardId) : null
    if (hold !== null)
      return `${hold}; release it before a takeover`
    const task = this.launchNobodyTook(cardId) === null ? this.liveTask(cardId) : null
    if (task !== null)
      return `card #${cardId} has a bus route: the ${task.queue} task ${task.task_key} is ${task.state}`
    const turn = this.latestTurn(cardId)
    if (turn?.type === CARD_STARTED && startStillOpen(this.port, this.db, cardId, turn.id))
      return `card #${cardId} has a bus route: its session started at event ${turn.id} has not ended`
    return null
  }

  settledFlags(): string[] {
    const history = this.port.events(this.db, { legacy: true }).flatMap(({ data }) => data === null ? [] : [data])
    return flagsOf('--settled', [...settledCards(history, cardStatesOf(this.cards))].map(card => `#${card}`))
  }

  sameWordsBoundTo(words: string, cards: readonly number[]): number | null {
    if (cards.length === 0)
      return null
    const same = decisionsInForceAt(this.db, this.clock()).find(decision => sameDecisionWords(decision.text, words) && cards.every(card => decision.cards.includes(card)))
    return same?.decisionId ?? null
  }

  writtenDecision(args: string[]): { code: number, lines: string[] } {
    try {
      return this.tools.addDecision(args)
    }
    catch (error) {
      return { code: 1, lines: [`decisions:add failed: ${messageOf(error)}`] }
    }
  }

  private rejectedEventsOf(cardId: number): Set<unknown> {
    return new Set(this.port.events(this.db, { types: [REJECTED], card: cardId, legacy: EITHER_JOURNAL }).map(rejection => rejection.data?.event_id))
  }
}
