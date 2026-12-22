import type { RequestContext, RequestSlices } from './context.js'
import { ownerMoveAnswerLine, ownerMoveCommand } from '../../core/owner-commands.js'
import { ownerMoveExecutor } from './owner-move.js'
import { CARD_DROPPED, CHILD_ENDED, CHILD_STARTED, LEASED, OWNER, TASK_LEASED } from './reach.js'
import { ENDED_CARDS, text } from './request.js'

const CHILD_MODE = 'child'

function executorRuns(slices: RequestSlices, cardId: number, taskKey: string): boolean {
  const leasedAt = slices.where({ card: cardId }).slice(TASK_LEASED, ['task_key']).filter(lease => lease.fields.task_key === taskKey).at(-1)?.id
  if (leasedAt === undefined)
    return false
  const read = slices.where({ from: leasedAt })
  const ends = read.slice(CHILD_ENDED, ['pid', 'task_key']).filter(end => end.fields.task_key === taskKey)
  return read.slice(CHILD_STARTED, ['mode', 'pid', 'task_key'])
    .filter(start => start.fields.task_key === taskKey && start.fields.mode === CHILD_MODE)
    .some(start => !ends.some(end => end.id > start.id && end.fields.pid === start.fields.pid))
}

function runningWorkOf(context: RequestContext, cardId: number): string | null {
  const start = context.openSessionOf(cardId)
  if (start !== null)
    return `the session started at event ${start}`
  const slices = context.port.slicesOf(context.db)
  const task = context.port.tasksOfCard(context.db, cardId).find(held => held.state === LEASED && executorRuns(slices, cardId, held.task_key))
  return task === undefined ? null : `the ${task.queue} session of task ${task.task_key}`
}

function dropRefusalOf(context: RequestContext, cardId: number): string | null {
  const card = context.heldCard(cardId)
  if (card === null)
    return `the bus holds no card #${cardId}; there is nothing to drop`
  if (ENDED_CARDS.has(card.state))
    return `card #${cardId} is ${card.state}; there is nothing to drop`
  const running = runningWorkOf(context, cardId)
  return running === null ? null : `card #${cardId} runs ${running}; the move that comes first is owner.stop: ${ownerMoveAnswerLine('stop', cardId)}`
}

export const execute = ownerMoveExecutor('owner.drop', ({ context, request, payload, cardId, ts }) => {
  const reason = text(payload.reason)
  if (reason === null)
    return { done: false, why: `${ownerMoveCommand('drop', cardId)} names no reason; the owner drops a card with ${ownerMoveAnswerLine('drop', cardId)}` }
  context.port.appendEvent(context.db, { ts, type: CARD_DROPPED, actor: OWNER, cardId, pr: null, head: null, dedupeKey: `${CARD_DROPPED}:request-${request}`, payload: { request, reason }, legacy: false })
  return { done: true, why: `${CARD_DROPPED} #${cardId}: ${reason}` }
}, dropRefusalOf)
