import type { Queue, QueuedTask, TaskRow } from './names.js'
import { QUEUE_NAMES, QUEUES_OF_A_CARD_BODY, QUEUES_OF_A_DECISION, QUEUES_OF_A_GENERATION, QUEUES_OF_AN_ACTION } from './names.js'
import { FULL_SHA, positiveInteger } from './store.js'

export const BODY_SHA = /^[0-9a-f]{8,64}$/
const ACTION_WORD = /^[a-z][a-z0-9-]*$/
export const RETRY_AFTER = /retry after (\d+) s/

const KEY_TAILS: Partial<Record<Queue, RegExp>> = {
  answer: /(?::card-body-(?<cardBody>[0-9a-f]{8,64}))?(?::act-(?<action>[a-z][a-z0-9-]*))?(?::decision-(?<decision>[1-9]\d*))?(?::stop-(?<stop>[1-9]\d*))?$/,
  update: /(?::act-(?<action>[a-z][a-z0-9-]*))?(?::decision-(?<decision>[1-9]\d*))?$/,
  merge: /(?::pr-body-(?<prBody>[0-9a-f]{8,64}))?(?::decision-(?<decision>[1-9]\d*))?$/,
  witness: /(?::card-body-(?<cardBody>[0-9a-f]{8,64}))?(?::base-(?<base>[0-9a-f]{40}))?$/,
  close: /(?::card-body-(?<cardBody>[0-9a-f]{8,64}))?$/,
}
const REVIEW_INPUT_TAIL = /:pr-body-(?<prBody>[0-9a-f]{8,64}):card-body-(?<cardBody>[0-9a-f]{8,64}|-)$/

export function taskKey(task: Pick<QueuedTask, 'queue' | 'cardId' | 'pr' | 'head' | 'generation' | 'input'>): string {
  if (!QUEUE_NAMES.includes(task.queue))
    throw new Error(`unknown queue: ${task.queue}`)
  if (!positiveInteger(task.cardId))
    throw new Error(`card_id is not a positive integer: ${task.cardId}`)
  if (task.pr !== undefined && !positiveInteger(task.pr))
    throw new Error(`pr is not a positive integer: ${task.pr}`)
  if (task.head !== undefined && !FULL_SHA.test(task.head))
    throw new Error(`head is not a full sha: ${task.head}`)
  if (task.generation !== undefined) {
    if (task.generation === '' || task.pr !== undefined || task.head !== undefined)
      throw new Error(`a generation names a task with no pr and no head: ${task.generation}`)
    return `${task.queue}:${task.cardId}:${task.generation}`
  }
  return `${task.queue}:${task.cardId}:${task.pr ?? '-'}:${task.head ?? '-'}${reviewInputSegment(task)}`
}

function reviewInputSegment({ queue, pr, head, input }: Pick<QueuedTask, 'queue' | 'pr' | 'head' | 'input'>): string {
  if (input === undefined)
    return ''
  if (queue !== 'review' || pr === undefined || head === undefined)
    throw new Error(`only a review task of a pull request head carries a review input: ${queue}`)
  if (!BODY_SHA.test(input.prBody) || (input.cardBody !== null && !BODY_SHA.test(input.cardBody)))
    throw new Error(`a review input is a pull request body sha and a card body sha: ${input.prBody}, ${input.cardBody}`)
  return `:pr-body-${input.prBody}:card-body-${input.cardBody ?? '-'}`
}

function segment(name: string, value: string | number | undefined, fits: boolean, refusal: string): string {
  if (value === undefined)
    return ''
  if (!fits)
    throw new Error(refusal)
  return `:${name}-${value}`
}

export function keyOf(task: QueuedTask): string {
  const { queue, cardBody, base, prBody, action, decision, stop } = task
  return [
    taskKey(task),
    segment('card-body', cardBody, QUEUES_OF_A_CARD_BODY.includes(queue) && BODY_SHA.test(cardBody ?? ''), `only an answer task carries a card body sha, or a witness or a close task: ${queue}, ${cardBody}`),
    segment('base', base, queue === 'witness' && cardBody !== undefined && FULL_SHA.test(base ?? ''), `only a witness task with a card body carries a base sha: ${queue}, ${base}`),
    segment('pr-body', prBody, queue === 'merge' && task.pr !== undefined && BODY_SHA.test(prBody ?? ''), `only a merge task of a pull request carries a pull request body sha: ${queue}, ${prBody}`),
    segment('act', action, QUEUES_OF_AN_ACTION.includes(queue) && ACTION_WORD.test(action ?? ''), `only an answer or an update task carries the action it stands for, a lowercase word: ${queue}, ${action}`),
    segment('decision', decision, QUEUES_OF_A_DECISION.includes(queue) && positiveInteger(decision ?? 0), `only an answer task carries a decision id, or a merge or an update task the card's decision withdraws: ${queue}, ${decision}`),
    stop === undefined ? '' : `:stop-${stop}`,
  ].join('')
}

export function answerCardBodyOf(row: { card_body?: unknown }): string | undefined {
  return typeof row.card_body === 'string' && BODY_SHA.test(row.card_body) ? row.card_body : undefined
}

export function segmentsOfKey(queue: Queue, key: string): Partial<QueuedTask> {
  if (queue === 'review') {
    const input = REVIEW_INPUT_TAIL.exec(key)?.groups
    return input === undefined ? {} : { input: { prBody: input.prBody!, cardBody: input.cardBody === '-' ? null : input.cardBody! } }
  }
  const found = KEY_TAILS[queue]?.exec(key)?.groups ?? {}
  const numberOf = (text: string | undefined): number | undefined => text === undefined ? undefined : Number(text)
  return { cardBody: found.cardBody, base: found.base, prBody: found.prBody, action: found.action, decision: found.stop === undefined ? numberOf(found.decision) : undefined, stop: numberOf(found.stop) }
}

export function actionOfKey(queue: Queue, key: string): string | undefined {
  return segmentsOfKey(queue, key).action
}

export function generationFieldOnFake(generation: string | undefined): { generation?: string } {
  return generation === undefined ? {} : { generation }
}

export function generationOf(row: Pick<TaskRow, 'task_key' | 'queue' | 'card_id' | 'pr' | 'head'>): { generation?: string } {
  const prefix = `${row.queue}:${row.card_id}:`
  const named = QUEUES_OF_A_GENERATION.includes(row.queue) && row.pr === null && row.head === null && row.task_key !== `${prefix}-:-` && row.task_key.startsWith(prefix)
  return named ? { generation: row.task_key.slice(prefix.length) } : {}
}
