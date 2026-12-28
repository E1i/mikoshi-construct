import type { Answer, Question, QuestionOption, Refused } from '../ports/question.js'
import type { CardBusEvent, CardBusEventsQuery, EitherJournal } from './card-reads.js'
import { OWNER_WAIT_OPENED, WINDOW_REQUEST } from '../events/events.js'
import { WINDOW_TAKES } from '../ports/bus-questions.js'
import { ANSWER_CONTRACT, chosenOption, parseAnswer, parseQuestion } from '../ports/question.js'
import { downgradeAskedOn } from './downgrade-wait.js'

export interface AnswerJournal {
  events: (query: CardBusEventsQuery) => readonly CardBusEvent[]
}

const EITHER_JOURNAL: EitherJournal = 'either'
const NO_QUESTION_STORED = 'no-question-stored'
const STAYS_OPEN: QuestionOption = { label: 'keep it open', effect: 'the wait stays open and nothing moves', action: 'keep-open' }
const OPTION_AND_COMMENT = /^(\d+)(?:\s+(\S[\s\S]*))?$/

function fixedQuestion(id: string, card: number | null, text: string): Question {
  return {
    contract: 1,
    id: `${NO_QUESTION_STORED}-${id}`,
    kind: 'owner-kept-decision',
    card,
    text,
    paths: [],
    options: [WINDOW_TAKES, STAYS_OPEN],
    recommended: 1,
    why: 'The wait was stored without a question, so no answer to it allows anything.',
  }
}

export function isTheFixedQuestion(question: Question): boolean {
  return question.id.startsWith(`${NO_QUESTION_STORED}-`)
}

export function questionOfWait({ events }: AnswerJournal, id: string): Question | Refused {
  const [opened] = events({ types: [OWNER_WAIT_OPENED], keys: [`${OWNER_WAIT_OPENED}:${id}`], legacy: EITHER_JOURNAL })
  const downgrade = downgradeAskedOn(events, id)
  const asked = opened?.data?.question ?? downgrade?.question ?? null
  if (asked === null) {
    const said = opened?.data?.text ?? downgrade?.actions.join('; ')
    return fixedQuestion(id, opened?.card_id ?? null, typeof said === 'string' && said !== '' ? said : `${id} waits for the owner`)
  }
  const parsed = parseQuestion(asked)
  return 'record' in parsed ? parsed.record : parsed
}

export function windowAnswer(question: Question, said: string): Answer | null {
  const written = OPTION_AND_COMMENT.exec(said.trim())
  return written === null ? null : { contract: ANSWER_CONTRACT, question: question.id, option: Number(written[1]), by: 'window', comment: written[2] ?? null }
}

function recordedOption(journal: AnswerJournal, closed: CardBusEvent): QuestionOption | null {
  const { id, request } = closed.data ?? {}
  const question = typeof id === 'string' ? questionOfWait(journal, id) : null
  if (question === null || 'refused' in question || !Number.isInteger(request))
    return null
  const [written] = journal.events({ types: [WINDOW_REQUEST], ids: [Number(request)], legacy: EITHER_JOURNAL })
  const said = written?.data?.answer
  const parsed = parseAnswer(typeof said === 'string' ? windowAnswer(question, said) : said)
  const chosen = 'record' in parsed ? chosenOption(question, parsed.record) : parsed
  return 'option' in chosen ? chosen.option : null
}

export function answeredWithoutAWiden(journal: AnswerJournal, closed: CardBusEvent): boolean {
  const option = recordedOption(journal, closed)
  return option !== null && option.action !== 'widen'
}
