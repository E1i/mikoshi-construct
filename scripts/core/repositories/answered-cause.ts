import type { AnswerLease, AnswerReadings } from './answer-repository.js'
import { AMENDING_SOURCES } from '../card-automaton.js'
import { CARD_ADMITTED, CARD_ANSWERED } from '../events.js'

export type AnsweredTask = Pick<AnswerLease, 'taskKey' | 'cardId' | 'pr' | 'head'>

export interface AnsweredCause {
  cause: string
  push: number
  head: string
}

const STOP_OF_THE_KEY = /:stop-([1-9]\d*)$/
const VERDICT_OF_THE_KEY = /:act-verdict-([1-9]\d*)$/

type CauseReads = Pick<AnswerReadings, 'events' | 'decisionOfKey' | 'decisionsInForceAt' | 'decisionRecordedAfter'>

function causeOf(answers: CauseReads, { taskKey, pr, head }: AnsweredTask): { name: string, since: number } | null {
  if (answers.decisionOfKey(taskKey) !== undefined)
    return null
  const stop = STOP_OF_THE_KEY.exec(taskKey)?.[1]
  if (stop !== undefined)
    return { name: `stop ${stop}`, since: Number(stop) }
  const verdict = VERDICT_OF_THE_KEY.exec(taskKey)?.[1]
  if (verdict === undefined || pr === null || head === null)
    return null
  const judged = answers.events({ pr, head, limit: 1 })[0]
  return judged === undefined ? null : { name: `changes verdict ${verdict} on ${head}`, since: judged.id }
}

function reopenedAfter(answers: CauseReads, cardId: number, push: number, now: Date): boolean {
  return answers.events({ types: [CARD_ADMITTED], card: cardId }).some(admitted => admitted.id > push && AMENDING_SOURCES.has(admitted.data?.source))
    || answers.decisionsInForceAt(now).some(decision => decision.cards.includes(cardId) && answers.decisionRecordedAfter(decision.decisionId, push))
}

export function answeredCauseOf(answers: CauseReads, task: AnsweredTask, now: Date): AnsweredCause | null {
  const cause = causeOf(answers, task)
  if (cause === null)
    return null
  const push = answers.events({ types: [CARD_ANSWERED], card: task.cardId, newestFirst: true })
    .find(({ id, data }) => id > cause.since && typeof data?.to === 'string' && data.to !== data.from)
  const head = push?.data?.to
  if (push === undefined || typeof head !== 'string')
    return null
  const judgesThePush = VERDICT_OF_THE_KEY.test(task.taskKey) && head === task.head
  return judgesThePush || reopenedAfter(answers, task.cardId, push.id, now) ? null : { cause: cause.name, push: push.id, head }
}
