import type { AnswerBinding, AnswerCandidate, AnswerRepository, AnswerSql, AnswerTask, QuestionAnswered } from '../../core/repositories/answer-repository.js'
import type { QuestionPr } from './question-candidates.js'
import { aDowngradeWaitOpenOn, notACardOf } from '../../core/card/card-reads.js'
import { CARD_HELD, CARD_RELEASED, CARD_STOPPED, POLICY_DENIED, REVIEW_RECORDED, WITNESS_RECORDED } from '../../core/events/events.js'
import { LEASED_TASK as LEASED } from '../../core/order/turn.js'
import { openPrsWhere } from '../../core/pr/pr-readings.js'
import { MAIN_BRANCH } from '../../ports/identifier-shapes.js'
import { answerActionOf } from './answer-action.js'
import { endedCardOf, strandedAnswers } from './duties/index.js'
import { questionCandidatesOn } from './question-candidates.js'

export interface AnswerParts extends AnswerBinding {
  bus: AnswerSql
  answered: QuestionAnswered
  windowWho: string
}

type SqlBus = Pick<AnswerSql, 'eventsWhere'>

function downgradeWaitOpenOn(bus: SqlBus, card: string): string {
  return aDowngradeWaitOpenOn(card, bus.eventsWhere)
}

function anEvent(bus: SqlBus, alias: string, condition: string): string {
  return `EXISTS (${bus.eventsWhere(alias, '1', condition)})`
}

function takenOverAndReleasedSinceTheStop(bus: SqlBus): string {
  const releasedAfterTheTakeover = anEvent(bus, 'released', `released.type = '${CARD_RELEASED}' AND released.legacy = 0 AND released.card_id = stop.card_id AND released.id > taken.id`)
  return anEvent(bus, 'taken', `taken.type = '${CARD_HELD}' AND taken.legacy = 0 AND taken.card_id = stop.card_id AND taken.id > stop.id AND json_extract(taken.payload, '$.takeover') = 1
  AND ${releasedAfterTheTakeover}`)
}

function anOpenQuestionStandsLast({ bus, answered }: AnswerParts): string {
  return anEvent(bus, 'stop', `stop.id = ${bus.latestTurnOf('prs.card_id')}
    AND stop.type = '${CARD_STOPPED}' AND ${bus.anOpenQuestion(answered)} AND NOT ${takenOverAndReleasedSinceTheStop(bus)}`)
}

function heldByADependency(answers: AnswerRepository, merged: readonly number[], { pr, card_id: card, head }: QuestionPr): boolean {
  return card !== null && (answers.unmergedDependenciesOf(card, merged).length > 0 || (head !== null && answers.dependencyUpdateDueOn(merged, { card, pr, head })))
}

function questionCandidates(answers: AnswerRepository, { bus, windowWho }: AnswerParts, merged: readonly number[]): AnswerCandidate[] {
  const journal = answers.journal()
  return questionCandidatesOn({
    ...answers.cards(),
    events: journal.events,
    lastPer: journal.lastPer,
    prOf: answers.pullRequestOf,
    heldByADependency: pr => heldByADependency(answers, merged, pr),
    cardBodyOf: answers.bodyShaOf,
  }, { windowWho, launchStopKey: bus.launchStopKey })
}

function theChangesVerdictAnswered(bus: AnswerSql): string {
  return `CASE WHEN verdict_on_head = 'changes' THEN ${bus.latestEventIdWhere('verdict', `verdict.type = '${REVIEW_RECORDED}' AND verdict.legacy = 0 AND verdict.pr = prs.pr AND verdict.head = prs.head
  AND json_extract(verdict.payload, '$.verdict') = 'changes'`)} END`
}

function answerCandidatesWhere(condition: string, parts: AnswerParts, { answeredPastAnUnmergedDependency = false } = {}): string {
  const { bus } = parts
  return openPrsWhere(`pr, card_id, head, ${bus.cardBodyShaOf('prs.card_id')} AS card_body, ${theChangesVerdictAnswered(bus)} AS verdict`, `${condition} AND card_id IS NOT NULL AND head IS NOT NULL
    AND ${notACardOf(parts.windowWho)('prs.card_id')}
    AND NOT ${downgradeWaitOpenOn(bus, 'prs.card_id')}
    ${answeredPastAnUnmergedDependency ? '' : `AND NOT ${bus.heldByADependency}`}
    AND NOT ${anOpenQuestionStandsLast(parts)}`)
}

function redCiCandidates(answers: AnswerRepository, parts: AnswerParts, merged: readonly number[]): AnswerCandidate[] {
  const query = answerCandidatesWhere(`ci = 'red' AND NOT ${parts.bus.aRerunDue}`, parts, { answeredPastAnUnmergedDependency: true })
  return answers.candidatesOf(query, merged).filter(({ pr, head }) => pr === null || head === null || !answers.failsOnlyWithMain(pr, head))
}

function answerQueries(parts: AnswerParts): readonly string[] {
  const { bus } = parts
  return [
    answerCandidatesWhere(`verdict_on_head = 'changes'`, parts),
    answerCandidatesWhere(`base = '${MAIN_BRANCH}' AND mergeable = 'dirty' AND draft = 0 AND ${anEvent(bus, 'refused', `refused.type = '${POLICY_DENIED}' AND refused.legacy = 0 AND refused.pr = prs.pr AND refused.head = prs.head
      AND json_extract(refused.payload, '$.reason') = '${bus.mergeRefused}'`)}`, parts),
    answerCandidatesWhere(anEvent(bus, 'red', `red.id = ${bus.latestEventIdWhere('latest', `latest.type = '${WITNESS_RECORDED}' AND latest.legacy = 0 AND latest.pr = prs.pr AND latest.head = prs.head`)}
      AND json_extract(red.payload, '$.verdict') = 'red'`), parts),
  ]
}

function strandedAnswerCandidates(answers: AnswerRepository, windowWho: string): AnswerCandidate[] {
  return strandedAnswers(answers).flatMap(({ card, answer }) => {
    const body = answers.shiftCardBodyOf(card, windowWho)
    return body === null ? [] : [{ pr: null, card_id: card, head: answer.to, ...body }]
  })
}

export function answerCandidates(answers: AnswerRepository, ts: string, parts: AnswerParts): AnswerTask[] {
  const { bus, windowWho } = parts
  const leased = answers.answerTasks().filter(task => task.state === LEASED)
  const answering = new Set(leased.map(row => row.card_id))
  const leasedKeys = new Set(leased.map(row => row.task_key))
  const merged = answers.mergedCards()
  const acted = [questionCandidates(answers, parts, merged), ...answerQueries(parts).map(query => answers.candidatesOf(query, merged)), redCiCandidates(answers, parts, merged)]
  const rows = [...acted.map(found => found.map(row => ({ ...row, action: answerActionOf((row as { verdict?: unknown }).verdict) }))), strandedAnswerCandidates(answers, windowWho)]
  const planned = rows.flatMap(found => answers.openAnswers(ts, found)).filter(task => !answering.has(task.cardId) || leasedKeys.has(bus.keyOf(task)))
  const ended = endedCardOf(answers)
  return answers.continued(planned, { decisions: answers.decisionsAt(ts), sql: { cardBody: bus.cardBodyShaOf, latestTurn: bus.latestTurnOf, notAWindowCard: notACardOf(windowWho), downgradeWaitOpenOn: card => downgradeWaitOpenOn(bus, card) }, pastTheLimit: (pr, head) => answers.outOfRounds(pr) && answers.mergeDecided(ts, pr, head) === null, cardBodyOf: bus.answerCardBodyOf }).filter(task => !ended(task.cardId))
}

export interface AnswerQueueSource<Bus> {
  queue: 'answer'
  enqueue: (bus: Bus, ts: string) => AnswerTask[]
}

export function answerSource(parts: AnswerParts): AnswerQueueSource<Parameters<AnswerParts['answers']>[0]> {
  return { queue: 'answer', enqueue: (bus, ts) => answerCandidates(parts.answers(bus), ts, parts) }
}
