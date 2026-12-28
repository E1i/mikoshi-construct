import type { QueueTaskRow } from '../../core/card/card-hold.js'
import type { AnswerRounds, AnswerScopeReads } from '../../core/repositories/answer-repository.js'
import { CARD_STOPPED, declaredPart } from '../../core/events/events.js'
import { objectOrEmpty, QUEUED } from '../../core/events/stored-event.js'
import { LEASED_TASK as LEASED } from '../../core/order/turn.js'
import { pathsOutside } from '../../policy/touch-scope.js'
import { admittedScopeOf } from './answer-source.js'

export interface AmendedStop {
  id: number
  payload: string
}

export function closeWaitOfAWidenStopTheAmendLifted(answers: AnswerScopeReads & Pick<AnswerRounds, 'latestWidenStopOf' | 'closeLiftedWaits'>, ts: () => string, actor: string, cardId: number): string[] {
  const stop = answers.latestWidenStopOf(cardId)
  const scope = admittedScopeOf(answers, cardId)
  if (stop === null || scope === null || scope.admission <= stop.id)
    return []
  if (pathsOutside(scope.touches, scope.creates, stop.widen).length > 0)
    return []
  return answers.closeLiftedWaits(ts, actor, cardId, {
    stop: stop.id,
    text: `card #${cardId} asks: ${String(stop.detail)}`,
    answer: `the amend admitted as event ${scope.admission} covers ${stop.widen.join(', ')}, the paths stop ${stop.id} refused`,
  })
}

function touchesAfterAmend(admitted: readonly string[], delta: string | null): Set<string> {
  const touches = new Set(admitted)
  for (const entry of (delta ?? '').split(',').map(each => each.trim()).filter(each => each !== '')) {
    if (entry.startsWith('-'))
      touches.delete(entry.slice(1))
    else
      touches.add(entry.replace(/^\+/, ''))
  }
  return touches
}

export function answerToResumeAfterAmend(answers: AnswerScopeReads & Pick<AnswerRounds, 'latestAnswerOf'>, cardId: number, stop: AmendedStop, delta: string | null): QueueTaskRow | string {
  const asked = declaredPart(CARD_STOPPED, objectOrEmpty(stop.payload)).widen
  const widen = Array.isArray(asked) ? asked.filter((each): each is string => typeof each === 'string') : []
  const scope = admittedScopeOf(answers, cardId)
  const uncovered = pathsOutside([...touchesAfterAmend(scope?.touches ?? [], delta)], scope?.creates ?? [], widen)
  if (widen.length === 0 || uncovered.length > 0)
    return `the stop ${stop.id} stays: card #${cardId} waits for ${widen.length === 0 ? 'the owner\'s answer to its question' : `touches that cover ${uncovered.join(', ')}`}, lifted by the owner's decision with --card #${cardId} or an amend`
  const task = answers.latestAnswerOf(cardId)
  if (task === null)
    return `the stop ${stop.id} is settled and card #${cardId} has no answer task to resume: it waits for the bus to derive one from its pull request, or for the window's takeover`
  return task.state === QUEUED || task.state === LEASED ? `the answer ${task.task_key} is ${task.state} already` : task
}
