import type { ScopedDecision } from '../core/decisions/decision-tables.js'
import type { Question, QuestionKind } from '../core/ports/question.js'
import { GENERATED_FILES } from '../core/layout/generated-files.js'
import { listEntriesAddedBy } from './derived-files.js'
import { isTheOwners, r1PathOf } from './question-decider.js'

export const BUS_ADAPTER_SUITE = 'contract/bus-adapter-suite.json'
const MODULE_FILES = GENERATED_FILES.moduleFiles.path
const BUS_MODULE = 'bus'
const PACK_TEST = /^scripts\/tests\/mutations\/[^/]+\.test\.ts$/
const TEST_FILE_END = /\.test\.ts$/
const TEST_HELPER = /["'`]((?:\.\/|\.\.\/(?!\.\.\/)|(?:\.\.\/)+(?:scripts\/)?tests\/)[^"'`]*)["'`]/
const SUITE_LINE_READ = /^\+\s*(?:(?:"[^"]+",?|[[\]])\s*)?$/

type TextOf = (file: string) => string | null
type InForce = readonly Pick<ScopedDecision, 'decisionId'>[]

export interface SuiteGrowth {
  added: readonly string[]
  textOf: TextOf
  unread?: string
}

export interface StandingFacts {
  decisions: InForce
  textOf: TextOf
}

export interface StandingAsk {
  kind: QuestionKind
  decisions: InForce
  suite: SuiteGrowth | null
}

interface StandingAnswer {
  decision: number
  unmetPart: (ask: StandingAsk) => string | null
}

export type StandingVerdict
  = | { kind: 'answered', decision: string }
    | { kind: 'asked', why: string | null }

function parsed(text: string | null): unknown {
  if (text === null)
    return null
  try {
    return JSON.parse(text) as unknown
  }
  catch {
    return null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const editsBeside = (test: string): string => test.replace(TEST_FILE_END, '.json')

function busFilesIn(text: string | null): ReadonlySet<unknown> | null {
  const modules = parsed(text)
  const files = isRecord(modules) && Object.hasOwn(modules, BUS_MODULE) ? modules[BUS_MODULE] : null
  return Array.isArray(files) ? new Set<unknown>(files) : null
}

function mutatedFilesIn(text: string | null): string[] | null {
  const edits = parsed(text)
  if (!Array.isArray(edits) || edits.length === 0)
    return null
  const files = edits.map((edit: unknown) => isRecord(edit) ? edit.file : null)
  return files.every(file => typeof file === 'string') ? files : null
}

function unmetByThePack(test: string, textOf: TextOf, busFiles: ReadonlySet<unknown>): string | null {
  if (!PACK_TEST.test(test))
    return `${test} is not the test file of a mutation pack under scripts/tests/mutations`
  const text = textOf(test)
  if (text === null)
    return `${test} could not be read`
  const mutated = mutatedFilesIn(textOf(editsBeside(test)))
  if (mutated === null)
    return `the mutated files could not be read from ${editsBeside(test)}`
  const foreign = mutated.find(file => !busFiles.has(file))
  if (foreign !== undefined)
    return `${test} mutates ${foreign}, which is not a file of the module ${BUS_MODULE}`
  const helper = TEST_HELPER.exec(text)?.[1]
  return helper === undefined ? null : `${test} names the test helper ${helper}, so the bus fake may run it`
}

function unmetByTheSuite({ suite }: StandingAsk): string | null {
  if (suite === null || suite.added.length === 0)
    return `the question names no test file that joins ${BUS_ADAPTER_SUITE}`
  if (suite.unread !== undefined)
    return suite.unread
  const busFiles = busFilesIn(suite.textOf(MODULE_FILES))
  if (busFiles === null)
    return `the files of the module ${BUS_MODULE} could not be read from ${MODULE_FILES}`
  return suite.added.map(test => unmetByThePack(test, suite.textOf, busFiles)).find(unmet => unmet !== null) ?? null
}

const BUS_PACK_JOINS_THE_SUITE: StandingAnswer = { decision: 1251, unmetPart: unmetByTheSuite }

export const STANDING_ANSWERS: Readonly<Record<QuestionKind, StandingAnswer | null>> = {
  'version-pr': null,
  'npm-stage': null,
  'security-invariants': null,
  'ratchet-growth': BUS_PACK_JOINS_THE_SUITE,
  'claude-config': null,
  'owner-merges': null,
  'workflows': null,
  'dropped-witness': null,
  'witness-moved': null,
  'outside-touches': null,
  'agent-question': null,
  'card-recut': null,
  'owner-kept-decision': BUS_PACK_JOINS_THE_SUITE,
  'owner-path': null,
  'owner-command': null,
  'dead-end': null,
  'release-run': null,
  'bus-repair': null,
  'intake-choice': null,
  'window-question': null,
  'round-limit': null,
}

export function standingAnswer(ask: StandingAsk): StandingVerdict {
  const row = STANDING_ANSWERS[ask.kind]
  if (row === null)
    return { kind: 'asked', why: null }
  const decision = `D-${row.decision}`
  if (!ask.decisions.some(({ decisionId }) => decisionId === row.decision))
    return { kind: 'asked', why: `${decision} is not in force` }
  const unmet = row.unmetPart(ask)
  return unmet === null ? { kind: 'answered', decision } : { kind: 'asked', why: `${decision} does not answer it: ${unmet}` }
}

export function suiteGrowthIn(patch: string, atHead: ReadonlyMap<string, string | null> | undefined): SuiteGrowth {
  const stray = patch.split('\n').find(line => line.startsWith('+') && !SUITE_LINE_READ.test(line))
  return { added: listEntriesAddedBy(patch), textOf: file => atHead?.get(file) ?? null, ...(stray === undefined ? {} : { unread: `the added line ${stray} is not one entry of ${BUS_ADAPTER_SUITE}` }) }
}

export function suiteFactsAtHead(patched: readonly { filename: string, patch?: string }[], textAtHead: TextOf): ReadonlyMap<string, string | null> | undefined {
  const patch = patched.find(({ filename }) => filename === BUS_ADAPTER_SUITE)?.patch
  const added = patch === undefined ? [] : listEntriesAddedBy(patch)
  if (added.length === 0)
    return undefined
  const files = [MODULE_FILES, ...added.filter(test => PACK_TEST.test(test)).flatMap(test => [test, editsBeside(test)])]
  return new Map(files.map(file => [file, textAtHead(file)]))
}

function suiteAskedIn({ paths, rows = [] }: Question, textOf: TextOf): SuiteGrowth | null {
  if (!paths.includes(BUS_ADAPTER_SUITE) || rows.length > 0)
    return null
  const carried = new Set([BUS_ADAPTER_SUITE, MODULE_FILES, ...paths.filter(file => PACK_TEST.test(file)).map(editsBeside)])
  return { added: paths.filter(file => !carried.has(file)), textOf }
}

export function standingDecisionOn(question: Question, { decisions, textOf }: StandingFacts): string | null {
  const verdict = standingAnswer({ kind: question.kind, decisions, suite: suiteAskedIn(question, textOf) })
  return verdict.kind === 'answered' ? verdict.decision : null
}

export function isLeftToTheOwner(question: Question, standing?: StandingFacts): boolean {
  if (!isTheOwners(question))
    return false
  return standing === undefined || r1PathOf(question) !== undefined || standingDecisionOn(question, standing) === null
}

export function underItsStandingDecision(question: Question, standing: StandingFacts): Question {
  const decision = isLeftToTheOwner(question, standing) ? null : standingDecisionOn(question, standing)
  return decision === null ? question : { ...question, decision }
}
