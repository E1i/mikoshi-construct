import type { RequestContext, RequestExecutor } from './context.js'
import type { Executed, RequestPayload } from './request.js'
import * as prs from '../../core/pr-readings.js'
import { windowSessionEndGround } from '../window-session-end.js'
import { CARD_ADMITTED, CARD_ANSWERED, CARD_HELD, CARD_STARTED, CARD_STOPPED, CARD_TAKEOVER, cardIdOf, openPrOfCard, OWNER, ownerHoldGroundOn, WITNESS_RECORDED } from './reach.js'
import { TAKEOVER_AFTER_MINUTES, text } from './request.js'

const MS_PER_MINUTE = 60_000

export const TAKEN_OVER = 'the window took the card over before any launch node leased its launch task'

const MOVING_QUEUES: ReadonlySet<string> = new Set(['answer', 'launch'])
const MOVING_TURNS = [CARD_ADMITTED, CARD_ANSWERED, CARD_STARTED, CARD_STOPPED]

function answerNeededOn({ db }: RequestContext, cardId: number): number | null {
  const needing = prs.ofCard(db, cardId).filter(pr => pr.state === 'open' && (pr.ci === 'red' || pr.verdict_on_head === 'changes'))
  return needing.length === 0 ? null : Math.max(...needing.map(pr => pr.pr))
}

function lastMoveOf({ port, db }: RequestContext, cardId: number): string | null {
  const turn = port.latest(db, { card: cardId, types: MOVING_TURNS })
  const moves = [
    ...port.tasksOfCard(db, cardId).filter(task => MOVING_QUEUES.has(task.queue)).map(task => task.event_id),
    ...turn === null ? [] : [turn.id],
  ]
  return moves.length === 0 ? null : port.byId(db, Math.max(...moves))?.ts ?? null
}

function noRouteGround(context: RequestContext, cardId: number): { named: string } | string {
  const { db, port } = context
  const untaken = context.launchNobodyTook(cardId)
  if (untaken !== null)
    return { named: `its only route is the launch task ${untaken.task_key}, which no launch node ever leased; the takeover withdraws it` }
  const turn = context.latestTurn(cardId)
  const stop = context.openOwnerStop(cardId)
  if (stop !== undefined && stop.id === turn?.id)
    return { named: `the owner stop ${stop.id} is its latest turn and has no lift` }
  const witness = port.latest(db, { card: cardId, types: [WITNESS_RECORDED] })
  if (witness?.data?.verdict === 'green' && openPrOfCard(db, cardId) === null)
    return { named: `its witnesses are green at ${witness.head ?? 'its head'} and it has no open pull request` }
  if (turn?.type !== CARD_STOPPED && answerNeededOn(context, cardId) === null)
    return `card #${cardId} is in no state that needs an answer or launch task, and no stop without a lift or green witness without a pull request names it; the bus has its route`
  const moved = lastMoveOf(context, cardId)
  if (moved === null)
    return `card #${cardId} has no recorded turn or task to measure the ${TAKEOVER_AFTER_MINUTES} minutes from; the bus has not taken it yet`
  const minutes = Math.floor((context.clock().getTime() - Date.parse(moved)) / MS_PER_MINUTE)
  return minutes >= TAKEOVER_AFTER_MINUTES
    ? { named: `no answer or launch task ran for ${minutes} minutes` }
    : `card #${cardId} last moved ${minutes} minutes ago, under the ${TAKEOVER_AFTER_MINUTES} a takeover waits for an answer or launch task`
}

export function takeover(context: RequestContext, request: number, payload: RequestPayload, owner = false): Executed {
  const { db, port } = context
  const cardId = cardIdOf(payload.card)
  const reason = text(payload.reason) ?? (owner ? `the owner's move` : null)
  if (cardId === null || reason === null)
    return { done: false, why: 'takeover needs a card and the reason the bus has no route for it' }
  const route = context.routeOf(cardId, owner)
  if (route !== null)
    return { done: false, why: route }
  const ground = owner ? { named: `the owner's word, with no ${TAKEOVER_AFTER_MINUTES} minutes and no route to wait out` } : windowSessionEndGround(port, db, cardId) ?? ownerHoldGroundOn(context.holds(), cardId) ?? noRouteGround(context, cardId)
  if (typeof ground !== 'object')
    return { done: false, why: ground }
  const ts = context.now()
  const actor = owner ? OWNER : context.actorOf(request)
  const pr = openPrOfCard(db, cardId)
  const headTaken = pr === null ? null : context.observed(pr)?.head ?? null
  const untaken = owner ? null : context.launchNobodyTook(cardId)
  port.inTransaction(db, () => {
    if (untaken !== null)
      port.withdrawLaunchWithin(db, ts, untaken, TAKEN_OVER)
    port.appendEvent(db, { ts, type: CARD_HELD, actor, cardId, pr: null, head: headTaken, dedupeKey: `${CARD_HELD}:request-${request}`, payload: { request, reason, takeover: true }, legacy: false })
    port.appendEvent(db, { ts, type: CARD_TAKEOVER, actor, cardId, pr: null, head: null, dedupeKey: `${CARD_TAKEOVER}:request-${request}`, payload: { request, reason, ground: ground.named }, legacy: false })
  })
  return { done: true, why: `${CARD_TAKEOVER} #${cardId} (${ground.named}): ${reason}` }
}

export const execute: RequestExecutor = (context, request, payload) => takeover(context, request, payload)
