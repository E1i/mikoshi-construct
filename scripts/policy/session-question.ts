import type { OptionAction, Question } from '../core/ports/question.js'
import type { Role } from '../ports/client/contract.js'
import path from 'node:path'
import { RATCHET_FILE } from '../core/layout/factory-paths.js'
import { parseQuestion, parseSessionQuestion, QUESTION_KINDS } from '../core/ports/question.js'
import { isTheOwners } from './question-decider.js'
import { mayDecide } from './role-contract.js'

export const WIDENED_KIND = 'outside-touches'
export const GROWTH_KIND = 'ratchet-growth'
const WIDEN_ACTION: OptionAction = 'widen'

export interface RefusedQuestion {
  raw: string
  reasons: string[]
  owners: boolean
  lacksWiden?: true
}

export type SessionQuestion = { record: Question } | { refused: RefusedQuestion }

export interface RuledPaths {
  widened: string[]
  outside: string[]
  dropped: string[]
}

export type RealSpelling = (file: string) => string
export type TreeText = (worktree: string, file: string) => string | null

export interface AskedIn {
  role: Role
  id: string
  card: number
  worktree: string
  realSpelling: RealSpelling
  treeText: TreeText
  notJson: string
}

export function isUnder(root: string, file: string): boolean {
  return file.startsWith(`${root}${path.sep}`)
}

export function inRepositorySpelling(worktree: string, file: string, realSpelling: RealSpelling): string {
  const root = path.resolve(worktree)
  const asked = path.resolve(root, file)
  const named = [[root, asked], [realSpelling(root), asked], [realSpelling(root), realSpelling(asked)]].find(([tree, each]) => isUnder(tree!, each!))
  if (named === undefined)
    return path.normalize(file)
  return `${path.relative(named[0]!, named[1]!)}${file.endsWith('/') ? '/' : ''}`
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

function ratchetRowsIn(text: string | null): readonly string[] | null {
  const recorded = text === null ? null : jsonOf(text)?.value
  return isObject(recorded) ? Object.keys(recorded) : null
}

function rowFaults({ kind, rows = [] }: Question, { worktree, treeText }: Pick<AskedIn, 'worktree' | 'treeText'>): string[] {
  if (rows.length === 0)
    return kind === GROWTH_KIND ? [`question.rows: the kind ${GROWTH_KIND} names the rows of ${RATCHET_FILE.path} it asks to grow`] : []
  const recorded = ratchetRowsIn(treeText(worktree, RATCHET_FILE.path))
  if (recorded === null)
    return [`question.rows: ${RATCHET_FILE.path} of the tree could not be read`]
  return rows.flatMap((row, at) => recorded.includes(row) ? [] : [`question.rows[${at}]: ${row} is not a row of ${RATCHET_FILE.path}`])
}

function ownDecisionFaults(question: Question, role: Role): string[] {
  return mayDecide(role, question.kind) && !isTheOwners(question)
    ? [`question.kind: the role ${role} decides ${question.kind} itself, so its session settles the question and does not ask it`]
    : []
}

function widenFaults({ kind, paths, options }: Question): string[] {
  return kind === GROWTH_KIND || paths.length === 0 || options.some(option => option.action === WIDEN_ACTION)
    ? []
    : [`question.options: the question names ${paths.join(', ')} in paths and no option has "action": "${WIDEN_ACTION}", so a yes would not widen the card; put it on the option that allows the paths`]
}

export function readSessionQuestion(raw: string, { role, id, card, worktree, realSpelling, treeText, notJson }: AskedIn): SessionQuestion {
  const json = jsonOf(raw)
  if (json === null)
    return { refused: { raw, reasons: [notJson], owners: false } }
  const refused = (reasons: string[]): SessionQuestion => ({ refused: { raw, reasons, owners: namesAnOwnerKind(json.value) } })
  const parsed = parseSessionQuestion(isObject(json.value) ? { ...json.value, id, card } : json.value)
  if (!('record' in parsed))
    return refused(parsed.refused)
  const record = { ...parsed.record, paths: [...new Set(parsed.record.paths.map(file => inRepositorySpelling(worktree, file, realSpelling)))] }
  const faults = [...rowFaults(record, { worktree, treeText }), ...ownDecisionFaults(record, role)]
  const unwidened = widenFaults(record)
  if (faults.length > 0)
    return refused([...faults, ...unwidened])
  return unwidened.length > 0 ? { refused: { raw, reasons: unwidened, owners: isTheOwners(record), lacksWiden: true } } : { record }
}

export function growthAsked(question: Question): string[] {
  return question.kind === GROWTH_KIND ? question.rows ?? [] : []
}

export function growthIn(questions: unknown): string[] {
  return Array.isArray(questions) ? questions.map(parseQuestion).flatMap(parsed => 'record' in parsed ? growthAsked(parsed.record) : []) : []
}

export function refusedLine({ raw, reasons }: RefusedQuestion): string {
  return `${raw}; the question record is refused: ${reasons.join('; ')}`
}

export function writeAgainLine({ raw, reasons }: RefusedQuestion): string {
  return `The bus refused your question record and opened no wait for it: ${reasons.join('; ')}. If the question still stands, write the whole record again with that repaired, beside every other question you still ask. The refused record was: ${raw}`
}

export function mayBeWidened(question: Question): boolean {
  return question.kind === WIDENED_KIND && !isTheOwners(question)
}

export function settledByWidening(question: Question, ruled: (paths: readonly string[]) => RuledPaths): boolean {
  if (!mayBeWidened(question))
    return false
  const { widened, outside, dropped } = ruled(question.paths)
  return widened.length > 0 && outside.length === 0 && dropped.length === 0
}
