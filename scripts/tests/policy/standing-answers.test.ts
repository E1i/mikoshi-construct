import type { ScopedDecision } from '../../core/decisions/decision-tables.js'
import type { MergeFacts } from '../../policy/policy.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { DECISION_RECORDED, OWNER_WAIT_OPENED, QUESTION_AGENT, QUESTION_OWNER } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { QUESTION_KINDS } from '../../core/ports/question.js'
import { onlyLackAWiden, questionStop, questionWaits } from '../../nodes/launch/session-questions.js'
import { mergePolicy } from '../../policy/policy.js'
import { isTheOwners, underItsStandingDecision } from '../../policy/question-decider.js'
import { BUS_ADAPTER_SUITE, STANDING_ANSWERS, standingAnswer, suiteFactsAtHead, suiteGrowthIn } from '../../policy/standing-answers.js'
import { busOnFakeStore } from '../bus/bus-fake.js'
import { cardBody } from '../bus/github-fake.js'
import { eventsOf, liveBench } from '../bus/merge-bench.js'
import { questionRecord } from '../nodes/question-report.js'

const { appendEvent } = busOnFakeStore(DatabaseSync, Rejection)

const PR = 970
const MODULE_FILES = 'contract/module-files.json'
const PACK = 'scripts/tests/mutations/bus-9001.test.ts'
const EDITS = 'scripts/tests/mutations/bus-9001.json'
const OTHER_PACK = 'scripts/tests/mutations/bus-9002.test.ts'
const OTHER_EDITS = 'scripts/tests/mutations/bus-9002.json'
const NO_PACK = 'scripts/tests/bus/new.test.ts'
const BUS_FILE = 'scripts/core/archive.ts'
const FOREIGN_FILE = 'scripts/policy/policy.ts'
const RATCHET = 'contract/ratchet.json'
const D_1251: ScopedDecision = { decisionId: 1251, text: 'words no check reads', cards: [] }
const OWNER_MERGES = readFileSync('architecture/owner-merges.md', 'utf8')
const PACK_TEXT = 'import { openBus } from \'../../core/db.js\'\n'

const editsOf = (...files: string[]): string => JSON.stringify(files.map((file, id) => ({ id, file })))
const adding = (...tests: string[]): string => `@@ -1,3 +1,${3 + tests.length} @@\n [\n   "scripts/tests/bus/db.test.ts",\n${tests.map(test => `+  "${test}",\n`).join('')}   "scripts/tests/bus/zz.test.ts"\n`

type Contents = Readonly<Record<string, string>>
const HEAD_TEXTS: Contents = {
  [MODULE_FILES]: JSON.stringify({ bus: [BUS_FILE, 'scripts/core/db.ts'], rules: [FOREIGN_FILE] }),
  [PACK]: PACK_TEXT,
  [EDITS]: editsOf(BUS_FILE, 'scripts/core/db.ts'),
}
const without = (file: string): Contents => Object.fromEntries(Object.entries(HEAD_TEXTS).filter(([name]) => name !== file))

interface Head {
  contents?: Contents
  patch?: string
  decisions?: ScopedDecision[]
  beside?: { filename: string, patch: string }[]
}

function factsOf({ contents = HEAD_TEXTS, patch = adding(PACK), decisions = [D_1251], beside = [] }: Head): MergeFacts {
  const patched = [{ filename: BUS_ADAPTER_SUITE, patch }, ...beside]
  const suiteAtHead = suiteFactsAtHead(patched, file => contents[file] ?? null)
  return { cardId: PR + 100, description: cardBody(PR), headRef: 'feat/card', title: 'feat: a pack', files: patched.map(file => file.filename), patched, ownerMergesText: OWNER_MERGES, shardActive: false, shardUnder: null, windowShard: null, decisions, ...(suiteAtHead === undefined ? {} : { suiteAtHead }) }
}

const NOT_DECIDED: [string, Head, string][] = [
  ['the decision is not in force', { decisions: [{ ...D_1251, decisionId: 1250 }] }, 'D-1251 is not in force'],
  ['a mutated file is of another module', { contents: { ...HEAD_TEXTS, [EDITS]: editsOf(BUS_FILE, FOREIGN_FILE) } }, `${PACK} mutates ${FOREIGN_FILE}, which is not a file of the module bus`],
  ['the module registry is unread', { contents: without(MODULE_FILES) }, `the files of the module bus could not be read from ${MODULE_FILES}`],
  ['the module registry is broken', { contents: { ...HEAD_TEXTS, [MODULE_FILES]: '{' } }, `the files of the module bus could not be read from ${MODULE_FILES}`],
  ['the edits are unread', { contents: without(EDITS) }, `the mutated files could not be read from ${EDITS}`],
  ['the edits name no file', { contents: { ...HEAD_TEXTS, [EDITS]: '[]' } }, `the mutated files could not be read from ${EDITS}`],
  ['an edit has no file', { contents: { ...HEAD_TEXTS, [EDITS]: '[{"id":1}]' } }, `the mutated files could not be read from ${EDITS}`],
  ['the pack test is unread', { contents: without(PACK) }, `${PACK} could not be read`],
  ['the pack test names a test helper', { contents: { ...HEAD_TEXTS, [PACK]: 'import { x } from \'../bus/bus-fake.js\'\n' } }, `${PACK} names the test helper ../bus/bus-fake.js, so the bus fake may run it`],
  ['an entry is no pack test', { patch: adding(PACK, NO_PACK) }, `${NO_PACK} is not the test file of a mutation pack`],
  ['the second pack is of another module', { patch: adding(PACK, OTHER_PACK), contents: { ...HEAD_TEXTS, [OTHER_PACK]: PACK_TEXT, [OTHER_EDITS]: editsOf(FOREIGN_FILE) } }, `${OTHER_PACK} mutates ${FOREIGN_FILE}`],
  ['a line holds more than one entry', { patch: `${adding(PACK)}+  "a.test.ts", "b.test.ts"\n` }, 'is not one entry of'],
]

const benches: MergeBench[] = []

afterEach(() => benches.splice(0).forEach(bench => bench.close()))

function mergedByTheNode(decisions: readonly number[], contents: Contents): { outcome: ReturnType<MergeBench['merge']>, waits: Record<string, unknown>[] } {
  const bench = liveBench()
  benches.push(bench)
  for (const id of decisions)
    appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: DECISION_RECORDED, actor: 'owner', cardId: null, pr: null, head: null, dedupeKey: `${DECISION_RECORDED}:${id}`, payload: { source: 'owner', decision_id: id, text: D_1251.text, scope: [] }, legacy: false })
  bench.gitHub.open({ number: PR, review: 'success', body: cardBody(PR), files: [BUS_ADAPTER_SUITE], patches: { [BUS_ADAPTER_SUITE]: adding(PACK) }, contents })
  bench.tick()
  const outcome = bench.merge(bench.lease()!)
  return { outcome, waits: eventsOf(bench.db, OWNER_WAIT_OPENED).filter(wait => wait.need === 'merge') }
}

describe('the table of standing answers', () => {
  it('every kind of question has its row, and only the growth of the suite is answered', () => {
    expect(Object.keys(STANDING_ANSWERS).sort()).toEqual(Object.keys(QUESTION_KINDS).sort())
    const answered = Object.entries(STANDING_ANSWERS).flatMap(([kind, row]) => row === null ? [] : [[kind, row.decision]])
    expect(answered).toEqual([['ratchet-growth', 1251], ['owner-kept-decision', 1251]])
  })

  it('a kind with no standing decision, and a question with no suite, stay asked', () => {
    const suite = suiteGrowthIn(adding(PACK), new Map(Object.entries(HEAD_TEXTS)))
    expect(standingAnswer({ kind: 'ratchet-growth', decisions: [D_1251], suite })).toEqual({ kind: 'answered', decision: 'D-1251' })
    expect(standingAnswer({ kind: 'version-pr', decisions: [D_1251], suite })).toEqual({ kind: 'asked', why: null })
    expect(standingAnswer({ kind: 'ratchet-growth', decisions: [D_1251], suite: null })).toMatchObject({ kind: 'asked' })
  })
})

describe('the merge policy reads the standing decision', () => {
  it('a pack test whose mutated files are all of the bus joins the suite', () => {
    expect(mergePolicy(factsOf({}))).toMatchObject({ kind: 'allowed', rule: 'auto' })
    expect(mergePolicy(factsOf({ patch: adding(PACK, OTHER_PACK), contents: { ...HEAD_TEXTS, [OTHER_PACK]: PACK_TEXT, [OTHER_EDITS]: editsOf(BUS_FILE) } }))).toMatchObject({ kind: 'allowed', rule: 'auto' })
  })

  it.each(NOT_DECIDED)('the owner is asked when %s', (_, head, unmet) => {
    expect(mergePolicy(factsOf(head))).toMatchObject({ kind: 'denied', rule: 'ratchet_grows', detail: expect.stringContaining(unmet) as unknown })
  })

  it('facts no caller read leave the question with the owner', () => {
    const { suiteAtHead: _, ...unread } = factsOf({})
    expect(mergePolicy(unread)).toMatchObject({ kind: 'denied', rule: 'ratchet_grows' })
  })

  it('the answer removes only its own denial', () => {
    const grown = { filename: RATCHET, patch: '@@ -1,2 +1,2 @@\n-  "lines:a.ts": 900,\n+  "lines:a.ts": 901,\n' }
    expect(mergePolicy(factsOf({ beside: [grown] }))).toMatchObject({ kind: 'denied', rule: 'ratchet_grows', detail: expect.stringContaining(RATCHET) as unknown })
    expect(mergePolicy(factsOf({ beside: [{ filename: '.github/workflows/ci.yml', patch: '@@ -1 +1 @@\n-a\n+b' }] }))).toMatchObject({ kind: 'denied' })
  })
})

describe('the merge node hands the policy the texts at the head', () => {
  it('with the decision in force it merges the pack and opens no owner wait', () => {
    const { outcome, waits } = mergedByTheNode([1251], HEAD_TEXTS)
    expect(outcome).toMatchObject({ kind: 'merged' })
    expect(waits).toEqual([])
  })

  it.each([
    ['without the decision', [], HEAD_TEXTS, 'D-1251 is not in force'],
    ['with a fact unread at the head', [1251], without(EDITS), `the mutated files could not be read from ${EDITS}`],
  ] as [string, number[], Contents, string][])('%s it asks the owner and names the part that did not hold', (_, decisions, contents, unmet) => {
    const { outcome, waits } = mergedByTheNode(decisions, contents)
    expect(outcome).toMatchObject({ kind: 'denied', denial: { rule: 'ratchet_grows' } })
    expect(waits).toEqual([expect.objectContaining({ text: expect.stringContaining(unmet) as unknown })])
  })
})

describe('the decider of session questions reads the standing decision', () => {
  const textOf = (file: string): string | null => HEAD_TEXTS[file] ?? null
  const standing = { decisions: [D_1251], textOf }
  const joins = questionRecord('may the pack join the suite?', { kind: 'owner-kept-decision', paths: [BUS_ADAPTER_SUITE, PACK, EDITS] })

  it('a question the decision settles goes to the window under its number', () => {
    expect(isTheOwners(joins)).toBe(true)
    expect(isTheOwners(joins, standing)).toBe(false)
    expect(underItsStandingDecision(joins, standing)).toEqual({ ...joins, decision: 'D-1251' })
    const asked = { records: [joins], refused: [] }
    const stop = { ended: 'it ended', asked, paths: { widen: [], dropped: [] }, refusal: null, reported: null }
    expect(questionStop({ ...stop, standing }).payload).toMatchObject({ reason: QUESTION_AGENT, window: [{ question: joins.text, decision: 'D-1251' }] })
    expect(questionStop(stop).payload).toMatchObject({ reason: QUESTION_OWNER })
    expect(questionWaits(PR, 's-1', asked, standing)).toMatchObject([{ decision: 'D-1251' }])
    expect(questionWaits(PR, 's-1', asked)[0]).not.toHaveProperty('decision')
    const lacking = { records: [joins], refused: [{ raw: 'x', reasons: ['y'], owners: false, lacksWiden: true as const }] }
    expect([onlyLackAWiden(lacking, standing), onlyLackAWiden(lacking)]).toEqual([true, false])
  })

  it.each([
    ['the decision is not in force', joins, { decisions: [], textOf }],
    ['a path is no pack test', { ...joins, paths: [...joins.paths, NO_PACK] }, standing],
    ['a path is critical', { ...joins, paths: [...joins.paths, 'eslint.config.mjs'] }, standing],
    ['the suite is not asked for', { ...joins, paths: [PACK] }, standing],
    ['a ratchet row is asked for beside it', { ...joins, rows: ['lines:a.ts'] }, standing],
    ['the tree does not hold the facts', joins, { decisions: [D_1251], textOf: () => null }],
  ])('it stays the owner\'s when %s', (_, question, facts) => {
    expect(isTheOwners(question, facts)).toBe(true)
    expect(underItsStandingDecision(question, facts)).toBe(question)
  })
})
