import type { Question } from '../../core/question.js'
import type { AskedPaths } from './asked-paths.js'
import type { LaunchWaitAsk } from './launch-executor.js'
import { riskOf } from '../../../src/card/risk.js'
import { OPEN_QUESTION, OUTSIDE_TOUCHES, QUESTION_AGENT, QUESTION_OWNER } from '../../core/events.js'
import { parseQuestion, QUESTION_KINDS } from '../../core/question.js'
import { cardDecisionCommand } from '../../policy/shards.js'
import { inRepositorySpelling, NOT_A_REPOSITORY_PATH } from './asked-paths.js'
import { sessionWrittenPart } from './continuation.js'

export interface RefusedQuestion {
  raw: string
  reasons: string[]
  owners: boolean
}

export interface AskedQuestions {
  records: Question[]
  refused: RefusedQuestion[]
}

export interface AskedBy {
  card: number
  start: string
  worktree: string
}

export interface RuledPaths {
  widened: string[]
  outside: string[]
  dropped: string[]
}

interface QuestionBlock {
  body: string
  closed: boolean
}

const WIDENED_KIND = 'outside-touches'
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

function jsonOf(text: string): { value: unknown } | null {
  try {
    return { value: JSON.parse(text) as unknown }
  }
  catch {
    return null
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function namesAnOwnerKind(value: unknown): boolean {
  return isObject(value) && Object.entries(QUESTION_KINDS).some(([kind, decider]) => kind === value.kind && decider === 'owner')
}

function inOneSpelling(paths: readonly string[], worktree: string): string[] {
  return [...new Set(paths.map(file => inRepositorySpelling(worktree, file)))]
}

function readBlock({ body, closed }: QuestionBlock, id: string, { card, worktree }: AskedBy): { record: Question } | { refused: RefusedQuestion } {
  const json = closed ? jsonOf(body) : null
  if (json === null)
    return { refused: { raw: body, reasons: [closed ? NOT_JSON : NO_CLOSING_FENCE], owners: false } }
  const parsed = parseQuestion(isObject(json.value) ? { ...json.value, id, card } : json.value)
  return 'record' in parsed ? { record: { ...parsed.record, paths: inOneSpelling(parsed.record.paths, worktree) } } : { refused: { raw: body, reasons: parsed.refused, owners: namesAnOwnerKind(json.value) } }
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

export function isTheOwners(question: Question): boolean {
  return QUESTION_KINDS[question.kind] === 'owner' || question.paths.some(file => riskOf(file).level === 'R1')
}

export function askedPathsOf({ records }: AskedQuestions): string[] {
  return [...new Set(records.flatMap(record => record.paths))]
}

function settledByWidening(question: Question, ruled: (paths: readonly string[]) => RuledPaths): boolean {
  if (question.kind !== WIDENED_KIND || isTheOwners(question))
    return false
  const { widened, outside, dropped } = ruled(question.paths)
  return widened.length > 0 && outside.length === 0 && dropped.length === 0
}

export function leftAfterTheWidening(asked: AskedQuestions, ruled: (paths: readonly string[]) => RuledPaths): AskedQuestions {
  return { records: asked.records.filter(record => !settledByWidening(record, ruled)), refused: asked.refused }
}

function decisionForTheWindow(question: Question): string | null {
  return isTheOwners(question) ? null : question.decision ?? null
}

const refusedLine = ({ raw, reasons }: RefusedQuestion): string => `${raw}; the question record is refused: ${reasons.join('; ')}`

export interface QuestionStop {
  ended: string
  asked: AskedQuestions
  paths: AskedPaths
  refusal: string | null
  reported: string | null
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

export function questionStop({ ended, asked, paths: { widen, dropped }, refusal, reported }: QuestionStop): StopOnQuestions {
  const { records, refused } = asked
  const blocker = [...records.map(record => record.text), ...refused.map(refusedLine)].join('; ')
  const asks = widen.length === 0 ? `${ended} and asks: ${blocker}` : `${ended} and asks to widen its touches to ${widen.join(', ')}: ${blocker}`
  const named = dropped.length === 0 ? asks : `${asks}; ${NOT_A_REPOSITORY_PATH}: ${dropped.join(', ')}`
  const owners = records.some(isTheOwners) || refused.some(each => each.owners)
  const onlyPaths = widen.length > 0 && refused.length === 0 && records.every(record => record.kind === WIDENED_KIND)
  const window = records.flatMap((record) => {
    const decision = decisionForTheWindow(record)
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

export function questionWaits(card: number, session: string, { records, refused }: AskedQuestions): LaunchWaitAsk[] {
  const asks = `card #${card} session ${session} asks`
  const wait: Omit<LaunchWaitAsk, 'text'> = { need: 'decision', command: cardDecisionCommand(card), card, lift: { on: ['decision', 'amend'] } }
  return [
    ...records.map((question): LaunchWaitAsk => {
      const decision = decisionForTheWindow(question)
      return decision === null ? { ...wait, text: `${asks}: ${question.text}`, question } : { ...wait, text: `${asks} the window, under ${decision}: ${question.text}`, decision, question }
    }),
    ...refused.map((each): LaunchWaitAsk => ({ ...wait, text: `${asks}: ${refusedLine(each)}` })),
  ]
}
