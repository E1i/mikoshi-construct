import type { AnswerJournal } from '../../core/card/recorded-answer.js'
import type { Answer, Question, QuestionOption, Refused } from '../../core/ports/question.js'
import type { RequestContext } from './context.js'
import { questionOfWait } from '../../core/card/recorded-answer.js'
import { ANSWER_CONTRACT, chosenOption, ownerOptionForm, parseAnswer } from './reach.js'

const OPTION_NUMBER = /^\d+$/

export interface ChosenAnswer {
  record: Answer
  option: QuestionOption
  question: Question
}

export interface OptionSaid {
  line: string
  record: Answer
}

export function askedOnTheWait({ port }: RequestContext, id: string): Question | Refused {
  return questionOfWait({ events: query => port.events(query) }, id)
}

function printedQuestion(id: string, { text, options, recommended }: Question): string[] {
  return [
    `${id} asks: ${text}`,
    ...options.map(({ label, effect }, index) => `  ${index + 1}. ${label} — ${effect}${index + 1 === recommended ? ' (recommended)' : ''}`),
    `answer with the number of an option: ${ownerOptionForm(id)}`,
  ]
}

function withTheOptions(id: string, question: Question, why: readonly string[]): Refused {
  return { refused: [`${id} is not answered: ${why.join('; ')}; nothing moves`, ...printedQuestion(id, question)] }
}

export function wordsRefused(id: string, question: Question | Refused): Refused {
  return 'refused' in question
    ? { refused: [`${id} carries a question the bus cannot read: ${question.refused.join('; ')}; nothing moves`] }
    : withTheOptions(id, question, ['words are not a choice'])
}

export function answerChecked(id: string, question: Question | Refused, written: unknown): ChosenAnswer | Refused {
  if ('refused' in question)
    return wordsRefused(id, question)
  const parsed = parseAnswer(written)
  if ('refused' in parsed)
    return withTheOptions(id, question, parsed.refused)
  const chosen = chosenOption(question, parsed.record)
  return 'refused' in chosen ? withTheOptions(id, question, chosen.refused) : { record: parsed.record, option: chosen.option, question }
}

export function answerLine(id: string, { contract, question, option, by, comment }: Answer): string {
  return `answer ${id}: ${JSON.stringify({ contract, question, option, by, comment })}`
}

export function optionSaid(reads: AnswerJournal, id: string, option: string, comment: string): OptionSaid | Refused {
  const question = questionOfWait(reads, id)
  if ('refused' in question || !OPTION_NUMBER.test(option))
    return wordsRefused(id, question)
  const answer = answerChecked(id, question, { contract: ANSWER_CONTRACT, question: question.id, option: Number(option), by: 'owner', comment: comment === '' ? null : comment })
  return 'refused' in answer ? answer : { line: answerLine(id, answer.record), record: answer.record }
}
