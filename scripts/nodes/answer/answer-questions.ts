import type { Question, QuestionDecider } from '../../core/ports/question.js'
import type { RuledPaths, SessionQuestion } from '../../policy/session-question.js'
import type { AnswerSource } from './answer-source.js'
import type { WidenScope } from './twin-widen.js'
import { existsSync, readFileSync } from 'node:fs'
import { sessionStopOf } from '../../core/card/card-hold.js'
import { OUTSIDE_TOUCHES } from '../../core/events/events.js'
import { QUESTION_KINDS } from '../../core/ports/question.js'
import { GROWTH_KIND, mayBeWidened, readSessionQuestion, refusedLine, settledByWidening, WIDENED_KIND, writeAgainLine } from '../../policy/session-question.js'
import { MAIN_BRANCH } from '../../ports/snapshot.js'
import { realSpelling, treeText } from '../../ports/worktree.js'
import { questionWidenOf } from './twin-widen.js'

export const NOT_A_RECORD = 'the question file holds no JSON question record'

export interface QuestionOrigin {
  id: string
  card: number
  worktree: string
}

export interface QuestionStopFields {
  code?: string
  blocker?: string
  paths?: string[]
  widen?: string[]
  questions: Question[]
}

export const QUESTION_EXAMPLE = {
  contract: 1,
  id: '1',
  kind: WIDENED_KIND,
  card: null,
  text: 'May the card edit the lint config, which its touches do not cover?',
  paths: ['eslint.config.mjs'],
  options: [
    { label: 'widen', effect: 'the card edits the file and goes on', action: 'widen' },
    { label: 'cut', effect: 'the edit moves to a card of its own' },
  ],
  recommended: 1,
  why: 'The new module needs its row there.',
  decision: null,
}

function kindsDecidedBy(decider: QuestionDecider): string {
  return Object.entries(QUESTION_KINDS).filter(([, by]) => by === decider).map(([kind]) => kind).join(', ')
}

export function questionRule(file: string): string {
  return `write one JSON question record, and nothing else, to ${file}, in the form ${JSON.stringify(QUESTION_EXAMPLE)}; a question written as a line of text is refused. The bus sets id and card itself, reads every path the question asks for in paths and never in text, and counts recommended from 1 over options. Who decides follows from kind, and a path of risk R1 in paths makes any question the owner's: the owner decides ${kindsDecidedBy('owner')}; the window decides ${kindsDecidedBy('window')}. A question with paths must have "action": "widen" on the option that allows them, or it is refused; only the kind ${GROWTH_KIND} needs none. The kind ${GROWTH_KIND} also names in rows, a list, every ratchet row it asks to grow. Where a decision in force already settles the question, put its number, D-<N>, into decision.`
}

export function writtenQuestionIn(file: string): string | null {
  const written = existsSync(file) ? readFileSync(file, 'utf8').trim() : ''
  return written === '' ? null : written
}

export function answerQuestion(raw: string, { id, card, worktree }: QuestionOrigin): SessionQuestion {
  return readSessionQuestion(raw, { role: 'answer', id, card, worktree, realSpelling, treeText, notJson: NOT_A_RECORD })
}

export function askedText(asked: SessionQuestion): string {
  return 'record' in asked ? asked.record.text : refusedLine(asked.refused)
}

function taskOf(source: AnswerSource): string {
  switch (source.kind) {
    case 'question':
      return source.detail
    case 'changes':
      return ['the review asked for changes', ...source.findings, ...(source.failedChecks ?? []).map(check => `CI is red: ${check}`)].join('; ')
    case 'ci':
      return `CI is red: ${source.failedChecks.join(', ')}`
    case 'decision':
      return `the owner decided D-${source.decisionId}: ${source.text}`
  }
}

export function sourceOfARefusedQuestion(source: AnswerSource, asked: SessionQuestion | null): AnswerSource | null {
  if (asked === null || !('refused' in asked) || asked.refused.lacksWiden !== true)
    return null
  return { kind: 'question', detail: `${writeAgainLine(asked.refused)} The round still answers: ${taskOf(source)}`, widen: null, events: source.events, decisions: source.decisions }
}

export function pathsSettledByWidening(asked: SessionQuestion, ruled: (paths: readonly string[]) => RuledPaths): string[] {
  return 'record' in asked && settledByWidening(asked.record, ruled) ? ruled(asked.record.paths).widened : []
}

export function wideningAsked(question: Question, scope: WidenScope | null, reservedAmong: (paths: readonly string[]) => string[]): string[] {
  const uncovered = mayBeWidened(question) ? questionWidenOf(scope, question.paths).uncovered : []
  const reserved = reservedAmong(uncovered)
  return reserved.length === 0 ? uncovered : reserved
}

export function windowStop(question: Question, widening: string[]): QuestionStopFields {
  const stop = sessionStopOf([question.text], () => widening)
  return stop?.code === OUTSIDE_TOUCHES ? { ...stop, widen: stop.paths, questions: [question] } : { questions: [question] }
}

function busQuestion({ id, card }: QuestionOrigin, asked: Pick<Question, 'text' | 'paths' | 'options' | 'why'>): SessionQuestion {
  return { record: { contract: 1, id, kind: 'agent-question', card, recommended: 1, ...asked } }
}

export function unmergedQuestion(by: QuestionOrigin, branch: string, problem: string, files: readonly string[]): SessionQuestion {
  return busQuestion(by, {
    text: `merging a fresh origin/${MAIN_BRANCH} into ${branch} ${problem} and the answer session did not resolve it`,
    paths: [...files],
    options: [{ label: 'resolve', effect: 'the next answer round resolves the merge in the card tree' }, { label: 'stop', effect: 'the card waits until its conflict is settled outside the round' }],
    why: 'The bus pushes no tree whose merge of the main branch is not concluded.',
  })
}

export function unresolvedImportRecord(by: QuestionOrigin, text: string): SessionQuestion {
  return busQuestion(by, {
    text,
    paths: [],
    options: [{ label: 'fix', effect: 'the next answer round creates the missing module or drops the import' }, { label: 'stop', effect: 'the card waits until its imports resolve' }],
    why: 'The bus pushes no tree whose changed files import a missing module.',
  })
}

export function startOverLineQuestion(by: QuestionOrigin, text: string): SessionQuestion {
  return busQuestion(by, {
    text,
    paths: [],
    options: [{ label: 'cut', effect: 'the card is made smaller, so its session starts under the line' }, { label: 'stop', effect: 'the card waits as it is' }],
    why: 'A session that starts over its context line ends before it does any work.',
  })
}
