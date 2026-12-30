import type { Question } from '../../core/ports/question.js'
import type { RefusedQuestion, RuledPaths, SessionQuestion } from '../../policy/session-question.js'
import type { StandingFacts } from '../../policy/standing-answers.js'
import type { Role } from '../../ports/client/contract.js'
import type { AskedPaths } from './asked-paths.js'
import type { LaunchWaitAsk } from './launch-executor.js'
import { OPEN_QUESTION, OUTSIDE_TOUCHES, QUESTION_AGENT, QUESTION_OWNER } from '../../core/events/events.js'
import { stoppedCardQuestion } from '../../core/ports/bus-questions.js'
import { readSessionQuestion, refusedLine, settledByWidening, WIDENED_KIND } from '../../policy/session-question.js'
import { cardDecisionCommand } from '../../policy/shards.js'
import { isLeftToTheOwner, underItsStandingDecision } from '../../policy/standing-answers.js'
import { realSpelling, treeText } from '../../ports/worktree.js'
import { NOT_A_REPOSITORY_PATH } from './asked-paths.js'
import { sessionWrittenPart } from './continuation.js'

export interface AskedQuestions {
  records: Question[]
  refused: RefusedQuestion[]
}

export interface AskedBy {
  role: Role
  card: number
  start: string
  worktree: string
}

interface QuestionBlock {
  body: string
  closed: boolean
}

const QUESTION_INFO = /^\s*question(?![\w-])/i
const FENCE = /^\s*(`{3,}(?!.*`)|~{3,})((?:[^~].*)?)$/
const OLD_QUESTION_LINE = /^(?:window-)?question:[ \t]*\S.*(?:\n(?!(?:window-)?question:)[ \t]*\S.*)*/gm
const NO_CLOSING_FENCE = 'the question block has no closing fence'
const NOT_JSON = 'the question block is not JSON'
const OLD_FORM = 'the question is a line of text, not a question block'

function closingFence(lines: readonly string[], from: number, ticks: string): number {
  return lines.findIndex((line, at) => {
    const fence = at > from ? FENCE.exec(line) : null
    return fence !== null && fence[1].startsWith(ticks) && fence[2].trim() === ''
  })
}

function questionBlocks(report: string): QuestionBlock[] {
  const lines = report.split(/\r?\n/)
  const blocks: QuestionBlock[] = []
  let at = 0
  while (at < lines.length) {
    const fence = FENCE.exec(lines[at])
    const close = fence === null ? -1 : closingFence(lines, at, fence[1])
    const closed = close >= 0
    if (fence !== null && QUESTION_INFO.test(fence[2]))
      blocks.push({ body: lines.slice(at + 1, closed ? close : lines.length).join('\n').trim(), closed })
    at = (closed ? close : at) + 1
  }
  return blocks
}

function readBlock({ body, closed }: QuestionBlock, id: string, { role, card, worktree }: AskedBy): SessionQuestion {
  return closed ? readSessionQuestion(body, { role, id, card, worktree, realSpelling, treeText, notJson: NOT_JSON }) : { refused: { raw: body, reasons: [NO_CLOSING_FENCE], owners: false } }
}

export function sessionQuestions(report: string | null, by: AskedBy): AskedQuestions {
  const written = sessionWrittenPart(report ?? '')
  const read = questionBlocks(written).map((block, at) => readBlock(block, `${by.start}:${at + 1}`, by))
  if (read.length === 0)
    return { records: [], refused: [...written.matchAll(OLD_QUESTION_LINE)].map(([raw]) => ({ raw, reasons: [OLD_FORM], owners: false })) }
  return { records: read.flatMap(each => 'record' in each ? [each.record] : []), refused: read.flatMap(each => 'refused' in each ? [each.refused] : []) }
}

export function asksNothing({ records, refused }: AskedQuestions): boolean {
  return records.length === 0 && refused.length === 0
}

export function onlyLackAWiden({ records, refused }: AskedQuestions, standing?: StandingFacts): boolean {
  return refused.length > 0 && refused.every(each => each.lacksWiden === true) && !records.some(record => isLeftToTheOwner(record, standing))
}

export function askedPathsOf({ records }: AskedQuestions): string[] {
  return [...new Set(records.flatMap(record => record.paths))]
}

export function leftAfterTheWidening(asked: AskedQuestions, ruled: (paths: readonly string[]) => RuledPaths): AskedQuestions {
  return { records: asked.records.filter(record => !settledByWidening(record, ruled)), refused: asked.refused }
}

function decisionForTheWindow(question: Question, standing?: StandingFacts): string | null {
  if (isLeftToTheOwner(question, standing))
    return null
  return (standing === undefined ? question : underItsStandingDecision(question, standing)).decision ?? null
}

export interface QuestionStop {
  ended: string
  asked: AskedQuestions
  paths: AskedPaths
  refusal: string | null
  reported: string | null
  standing?: StandingFacts
}

export interface QuestionStopPayload {
  reason: string
  code: string
  blocker: string
  paths: string[]
  detail: string
  widen: string[]
  dropped?: string[]
  stop_reason?: string
  window?: { question: string, decision: string }[]
  questions?: Question[]
}

export interface StopOnQuestions {
  payload: QuestionStopPayload
  opensWaits: boolean
}

export function questionStop({ ended, asked, paths: { widen, dropped }, refusal, reported, standing }: QuestionStop): StopOnQuestions {
  const { records, refused } = asked
  const blocker = [...records.map(record => record.text), ...refused.map(refusedLine)].join('; ')
  const asks = widen.length === 0 ? `${ended} and asks: ${blocker}` : `${ended} and asks to widen its touches to ${widen.join(', ')}: ${blocker}`
  const named = dropped.length === 0 ? asks : `${asks}; ${NOT_A_REPOSITORY_PATH}: ${dropped.join(', ')}`
  const owners = records.some(record => isLeftToTheOwner(record, standing)) || refused.some(each => each.owners)
  const onlyPaths = widen.length > 0 && refused.length === 0 && records.every(record => record.kind === WIDENED_KIND)
  const window = records.flatMap((record) => {
    const decision = decisionForTheWindow(record, standing)
    return decision === null ? [] : [{ question: record.text, decision }]
  })
  return {
    payload: {
      reason: owners ? QUESTION_OWNER : QUESTION_AGENT,
      code: onlyPaths ? OUTSIDE_TOUCHES : OPEN_QUESTION,
      blocker,
      paths: [...widen],
      detail: refusal === null ? named : `${named}; ${refusal}`,
      widen: [...widen],
      ...(dropped.length === 0 ? {} : { dropped: [...dropped] }),
      ...(reported === null ? {} : { stop_reason: reported }),
      ...(window.length === 0 ? {} : { window }),
      ...(records.length === 0 ? {} : { questions: records }),
    },
    opensWaits: owners || !onlyPaths,
  }
}

export function questionWaits(card: number, session: string, { records, refused }: AskedQuestions, standing?: StandingFacts): LaunchWaitAsk[] {
  const asks = `card #${card} session ${session} asks`
  const wait: Omit<LaunchWaitAsk, 'question'> = { need: 'decision', command: cardDecisionCommand(card), card, lift: { on: ['decision', 'amend'] } }
  const asked = records.map((question): LaunchWaitAsk => {
    const decision = decisionForTheWindow(question, standing)
    return decision === null ? { ...wait, question: { ...question, text: `${asks}: ${question.text}` } } : { ...wait, question: { ...question, text: `${asks} the window, under ${decision}: ${question.text}` }, decision }
  })
  return [...asked, ...refused.map((each): LaunchWaitAsk => ({ ...wait, question: stoppedCardQuestion(card, `${asks}: ${refusedLine(each)}`) }))]
}
