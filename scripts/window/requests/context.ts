import type { CardReads } from '../../core/card-reads.js'
import type { RoundRulePort, WindowShardPort } from '../../core/repositories/rule-repository.js'
import type { OpenOwnerStop, WindowRequestReads, WindowRequestRepository, WindowRequestWrites } from '../../core/repositories/window-request-repository.js'
import type { bodyNotFoldedYet, GitHub, HoldBus } from './reach.js'
import type { Executed, RequestPayload, RequestTask, RequestTools } from './request.js'
import { EITHER_JOURNAL } from '../../core/repositories/window-request-repository.js'
import { startStillOpen } from '../window-session-end.js'
import { CARD_ANSWERED, CARD_CONTINUED, CARD_STARTED, CARD_STOPPED, cardHoldOn, draftHoldOf, holdLayersOn, PR_OBSERVED, REJECTED, sameDecisionWords, settledCards } from './reach.js'
import { ENDED_CARDS, flagsOf, launchNobodyTookOf, liveTaskOf, messageOf } from './request.js'

export { EITHER_JOURNAL } from '../../core/repositories/window-request-repository.js'
export type { ArchivedCardEvents, OpenOwnerStop, RequestSlices, WindowRequestRepository } from '../../core/repositories/window-request-repository.js'

export interface PrAsObserved {
  card_id: number | null
  head: string | null
  state: string | null
  event_id: number
  body_sha: string | null
}

export type CardBodiesBus = Parameters<typeof bodyNotFoldedYet>[0]

export interface RequestBusReads extends WindowRequestReads, RoundRulePort, WindowShardPort {}

export type RequestBusWrites = WindowRequestWrites

export type WindowRequestBus = RequestBusReads & RequestBusWrites & CardBodiesBus

export const NO_REQUEST_BUS = 'the window request context holds no bus repository; the root binds it with requestRepositoryOver(windowRequestBus())'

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
  constructor(readonly bus: WindowRequestRepository | null, readonly clock: () => Date, readonly tools: RequestTools, readonly ownerChannel: string, readonly releaseVersion: () => string | null, readonly repository: string, readonly gitHub: GitHub) {}

  get port(): WindowRequestRepository {
    if (this.bus === null)
      throw new Error(NO_REQUEST_BUS)
    return this.bus
  }

  get cards(): CardReads {
    return this.port.cards()
  }

  holds(): HoldBus {
    return this.port.holds()
  }

  heldCard(cardId: number): HeldCard | null {
    return heldCardIn(this.cards, cardId)
  }

  liveTask(cardId: number): RequestTask | null {
    return liveTaskOf(this.port.tasksOfCard(cardId))
  }

  launchNobodyTook(cardId: number): RequestTask | null {
    return launchNobodyTookOf(this.port.tasksOfCard(cardId))
  }

  openOwnerStop(cardId: number | null): OpenOwnerStop | undefined {
    return this.port.openOwnerStopOf(cardId)
  }

  now(): string {
    return this.clock().toISOString()
  }

  observed(pr: number): PrAsObserved | undefined {
    const recorded = this.port.pullRequestOf(pr)
    if (recorded === null)
      return undefined
    const row = { card_id: recorded.card_id, head: recorded.head, state: recorded.state, event_id: recorded.event_id, body_sha: recorded.body_sha }
    const fresh = this.port.latest({ types: [PR_OBSERVED], pr, withHead: true })
    if (fresh === null || fresh.id <= row.event_id)
      return row
    const state = fresh.data?.state
    return { ...row, head: fresh.head, state: typeof state === 'string' ? state : row.state }
  }

  actorOf(request: number): string {
    return this.port.byId(request)?.actor as string
  }

  latestTurn(cardId: number, skipRejectedStarts = false): { id: number, type: string } | undefined {
    const rejected = skipRejectedStarts ? this.rejectedEventsOf(cardId) : new Set<unknown>()
    const turn = this.port.events({ card: cardId, types: TURNS, newestFirst: true }).find(event => !rejected.has(event.id))
    return turn === undefined ? undefined : { id: turn.id, type: turn.type }
  }

  openSessionOf(cardId: number): number | null {
    const turn = this.latestTurn(cardId, true)
    return (turn?.type === CARD_STARTED || turn?.type === CARD_CONTINUED) && startStillOpen(this.port, cardId, turn.id) ? turn.id : null
  }

  routeOf(cardId: number, owner = false): string | null {
    const card = this.heldCard(cardId)
    if (ENDED_CARDS.has(card?.state) || (owner && card === null))
      return card === null ? `the bus holds no card #${cardId}; there is nothing to move` : `card #${cardId} is ${card.state}; there is nothing to ${owner ? 'move' : 'take over'}`
    if (owner)
      return null
    const holds = this.holds()
    const layers = holdLayersOn(holds, cardId)
    const hold = layers.owner === null || layers.takeover !== null ? cardHoldOn(holds, cardId) ?? draftHoldOf(this.port, cardId) : null
    if (hold !== null)
      return `${hold}; release it before a takeover`
    const task = this.launchNobodyTook(cardId) === null ? this.liveTask(cardId) : null
    if (task !== null)
      return `card #${cardId} has a bus route: the ${task.queue} task ${task.task_key} is ${task.state}`
    const turn = this.latestTurn(cardId)
    if (turn?.type === CARD_STARTED && startStillOpen(this.port, cardId, turn.id))
      return `card #${cardId} has a bus route: its session started at event ${turn.id} has not ended`
    return null
  }

  settledFlags(): string[] {
    const history = this.port.events({ legacy: true }).flatMap(({ data }) => data === null ? [] : [data])
    return flagsOf('--settled', [...settledCards(history, cardStatesOf(this.cards))].map(card => `#${card}`))
  }

  sameWordsBoundTo(words: string, cards: readonly number[]): number | null {
    if (cards.length === 0)
      return null
    const same = this.port.decisionsInForceAt(this.clock()).find(decision => sameDecisionWords(decision.text, words) && cards.every(card => decision.cards.includes(card)))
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
    return new Set(this.port.events({ types: [REJECTED], card: cardId, legacy: EITHER_JOURNAL }).map(rejection => rejection.data?.event_id))
  }
}
