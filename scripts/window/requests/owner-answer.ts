import type { RequestExecutor } from './context.js'
import { CARD_ACTIONS } from '../../core/command-registry/owner-commands.js'
import { answeredByOption } from './chosen-action.js'
import { cardIdOf } from './reach.js'
import { OWNER_ANSWER_USAGE, text } from './request.js'

export const execute: RequestExecutor = (context, request, payload) => {
  const id = text(payload.id)
  if (id !== null)
    return answeredByOption(context, request, id, payload)
  const card = cardIdOf(payload.card)
  const moves = card === null ? '' : `; words move no card, and #${card} moves by one of ${CARD_ACTIONS.join(', ')}`
  return { done: false, why: `owner.answer needs a wait id Q<N>${moves}; ${OWNER_ANSWER_USAGE}` }
}
