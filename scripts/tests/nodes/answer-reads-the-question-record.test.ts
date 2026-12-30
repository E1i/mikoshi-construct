import type { Question, QuestionKind } from '../../core/ports/question.js'
import type { Lease } from '../bus/bus-fake.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { CARD_ADMITTED, CARD_ANSWERED, CARD_STARTED, CARD_STOPPED, DECISION_RECORDED, OUTSIDE_TOUCHES, OWNER_WAIT_OPENED, QUESTION_AGENT, QUESTION_OWNER, SCOPE_WIDENED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { RATCHET_FILE } from '../../core/layout/factory-paths.js'
import { parseQuestion, QUESTION_KINDS } from '../../core/ports/question.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { ownerQuestionPath, unselectedWitnessPrompt, windowGateRule } from '../../nodes/answer/answer-prompts.js'
import { answerQuestion, NOT_A_RECORD, QUESTION_EXAMPLE, questionRule, startOverLineQuestion, unmergedQuestion, unresolvedImportRecord, windowStop, writtenQuestionIn } from '../../nodes/answer/answer-questions.js'
import { claudeAnswerer } from '../../nodes/answer/answerer.js'
import { ratchetRefusal, refusalRepeatedLine } from '../../nodes/answer/derived-refusal.js'
import { mergePrompt } from '../../nodes/answer/duties/index.js'
import { growthIn } from '../../policy/session-question.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { AnswerExecutorOnTheFake as AnswerExecutor } from '../bus/answer-detection.js'
import { busOnFakeStore } from '../bus/bus-fake.js'
import { ranTheGreenGate } from '../bus/gate-stream.js'
import { sha } from '../bus/github-fake.js'
import { cardTransitionsOnTheFake, eventsOf, mergeBench } from '../bus/merge-bench.js'
import { claudeClient } from '../client/claude-client.js'
import { questionRecord, writtenQuestion } from './question-report.js'

const { appendEvent, leaseNext, queueTask } = busOnFakeStore(DatabaseSync, Rejection)

const CARD = 3108
const SESSION = 'card-session-3108'
const TOUCHED = 'scripts/a.ts'
const FREE = 'scripts/core/quality/layer-map.ts'
const R1_PATH = 'eslint.config.mjs'
const SUITE = 'contract/bus-adapter-suite.json'
const PACK = 'scripts/tests/mutations/bus-9001.test.ts'
const PACK_EDITS = 'scripts/tests/mutations/bus-9001.json'
const DEBT_ROW = 'debt:db:scripts/nodes/answer'
const LINES_ROW = 'lines:scripts/a.ts'
const UNKNOWN_ROW = 'debt:db:scripts/nowhere'
const PLAIN = 'which of the two readers holds the admission?'
const OWNER_WORDS = `may the card be re-cut in two, drop its witness and grow ${LINES_ROW} 4→5 in contract/ratchet.json? The owner must decide.`
const WIDENING_WORDS = `the touches do not cover ${FREE}; widen them`
const FREE_LINE = `may the touches widen to ${FREE}?`
const BY = { id: 'answer:3108:1', card: CARD, worktree: '/tree' }
const benches: MergeBench[] = []
const roots: string[] = []

afterEach(() => {
  benches.splice(0).forEach(made => made.close())
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function scratch(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'answer-question-record-'))
  roots.push(root)
  return root
}

interface Round {
  stop: Record<string, unknown> | undefined
  stops: number
  waits: Record<string, unknown>[]
  widened: unknown[]
  answered: number
  sessions: number
  prompts: string[]
}

function record(made: MergeBench, type: string, payload: Record<string, unknown>, key: string): void {
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type, actor: 'worker:launch:launch-1', cardId: CARD, pr: null, head: null, dedupeKey: `${type}:${key}`, payload, legacy: false })
  made.tick()
}

function treeIn(trees: string): string {
  const worktree = path.join(trees, `mc-${CARD}`)
  const files = { [FREE]: 'export {}\n', [R1_PATH]: 'export default []\n', [RATCHET_FILE.path]: JSON.stringify({ [DEBT_ROW]: 9, [LINES_ROW]: 4 }), [SUITE]: '[]\n', [PACK]: 'export {}\n', [PACK_EDITS]: '[{"file":"scripts/core/db.ts"}]', 'contract/module-files.json': '{"bus":["scripts/core/db.ts"]}' }
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(worktree, file)), { recursive: true })
    writeFileSync(path.join(worktree, file), text)
  }
  return worktree
}

const answering = async (...replies: readonly (string | null)[]): Promise<Round> => answeringUnder([], ...replies)

async function answeringUnder(decisions: readonly number[], ...replies: readonly (string | null)[]): Promise<Round> {
  const made = mergeBench()
  for (const id of decisions)
    appendEvent(made.db, { ts: made.clock.now().toISOString(), type: DECISION_RECORDED, actor: 'owner', cardId: null, pr: null, head: null, dedupeKey: `${DECISION_RECORDED}:${id}`, payload: { source: 'owner', decision_id: id, text: 'a pack of the bus joins the suite', scope: [] }, legacy: false })
  benches.push(made)
  const trees = scratch()
  const worktree = treeIn(trees)
  const answers = path.join(trees, 'answers')
  const text = `card: #${CARD} a-card [implement/construct/M/cheap/owner] · depends — · blocks —\nbranch: feat/card-${CARD}\ntouches: ${TOUCHED}\ncontinue: auto\nwho: shift\n\nDo it.\n`
  record(made, CARD_ADMITTED, { card: `#${CARD}`, lane: 'lane-1', decision: 'auto', contour: 'cheap', depends: [], admission: 'admission-1', text, textSha: textSha(text) }, 'admission-1')
  record(made, CARD_STARTED, { session: SESSION, worktree, branch: `feat/card-${CARD}`, base: sha('1') }, 'start')
  record(made, CARD_STOPPED, { reason: QUESTION_AGENT, detail: 'a question' }, 'first')
  const prompts: string[] = []
  let sessions = 0
  let published = 0
  const run = async (reply: () => string | null): Promise<void> => {
    const stop = Number((made.db.prepare('SELECT max(id) AS id FROM events WHERE type = ?').get(CARD_STOPPED) as { id: number }).id)
    queueTask(made.db, made.clock.now().toISOString(), { queue: 'answer', cardId: CARD, stop })
    made.tick()
    const lease = leaseNext(made.db, pullRequests(made.db), made.clock.now().toISOString(), 'answer', 'worker:answer:worker-1') as Lease
    const answerer = claudeAnswerer(answers, {
      client: claudeClient,
      cardText: () => null,
      available: () => true,
      remoteHead: () => published === 0 ? sha('a') : sha('b'),
      spawn: async (spawned) => {
        sessions += 1
        prompts.push(spawned.argv.join('\n'))
        ranTheGreenGate(spawned)
        const written = reply()
        if (written !== null)
          writeFileSync(ownerQuestionPath(answers, SESSION, lease.leaseGen), written)
        return 0
      },
      newSession: () => SESSION,
      now: Date.now,
      publish: () => {
        published += 1
      },
    })
    const executor = new AnswerExecutor({ cards: cardTransitionsOnTheFake(), silentMs: SILENT_MS, db: made.db, answerer, ownerMerges: () => '', clock: made.clock.now, trees: { home: trees, exists: existsSync, branchOf: pr => `feat/card-${pr}`, recreate: () => {}, bringTo: () => {} }, dirty: () => false, liveSession: () => null, prepare: () => {}, changedInTheTree: () => [FREE] })
    await executor.answer(lease)
    made.tick()
  }
  const left = [...replies]
  while (left.length > 0)
    await run(() => left.shift() ?? null)
  const stops = eventsOf(made.db, CARD_STOPPED).slice(1)
  return { stop: stops.at(-1), stops: stops.length, waits: eventsOf(made.db, OWNER_WAIT_OPENED), widened: eventsOf(made.db, SCOPE_WIDENED).map(event => event.paths), answered: eventsOf(made.db, CARD_ANSWERED).length, sessions, prompts }
}

const exampleIn = (prompt: string): unknown => JSON.parse(/in the form (\{.*\}); a question written/.exec(prompt)![1]!) as unknown

describe('the answer node reads the question record (#3108)', () => {
  it('the kind and the paths decide whose the answer question is and its words never do', async () => {
    const window = await answering(writtenQuestion(OWNER_WORDS, { id: 'forged', card: 1 }))
    expect(window.stop).toMatchObject({ reason: QUESTION_AGENT, detail: OWNER_WORDS, questions: [expect.objectContaining({ text: OWNER_WORDS, card: CARD })] })
    expect((window.stop?.questions as Question[])[0]!.id).toMatch(/^answer:/)
    expect(window.stop).not.toHaveProperty('widen')
    expect(window.waits).toEqual([])

    const ownersKinds = Object.entries(QUESTION_KINDS).flatMap(([kind, decider]) => decider === 'owner' && kind !== 'ratchet-growth' ? [kind as QuestionKind] : [])
    for (const kind of ownersKinds) {
      const owners = await answering(writtenQuestion(PLAIN, { kind, ...(kind === 'round-limit' ? { at: { pr: CARD, head: sha('a') } } : {}) }))
      expect(owners.stop, kind).toMatchObject({ reason: QUESTION_OWNER, detail: PLAIN })
      expect(owners.waits, kind).toEqual([expect.objectContaining({ text: `card #${CARD} asks: ${PLAIN}`, question: expect.objectContaining({ kind, card: CARD }) })])
    }

    const byPath = await answering(writtenQuestion(PLAIN, { paths: [FREE, R1_PATH] }))
    expect(byPath.stop).toMatchObject({ reason: QUESTION_OWNER, detail: PLAIN })
    expect(byPath.waits).toHaveLength(1)

    const reservedWidening = await answering(writtenQuestion(WIDENING_WORDS, { kind: 'outside-touches', paths: [R1_PATH] }))
    expect(reservedWidening.stop).toMatchObject({ reason: QUESTION_OWNER })
    expect(reservedWidening.stop).not.toHaveProperty('widen')
  })

  it('only a question of kind outside-touches is settled by widening, and only by the paths of its record', async () => {
    const settled = await answering(writtenQuestion(PLAIN, { kind: 'outside-touches', paths: [`./${FREE}`] }))
    expect(settled).toMatchObject({ widened: [[FREE]], stops: 0, sessions: 2, answered: 1 })

    const agents = await answering(writtenQuestion(WIDENING_WORDS, { paths: [FREE] }))
    expect(agents).toMatchObject({ widened: [], sessions: 1, stop: { reason: QUESTION_AGENT, detail: WIDENING_WORDS } })
    expect(agents.stop).not.toHaveProperty('code')

    const missing = 'nowhere/at-all'
    const unsettled = await answering(writtenQuestion(PLAIN, { kind: 'outside-touches', paths: [FREE, missing] }))
    expect(unsettled).toMatchObject({ widened: [], sessions: 1, waits: [{ need: 'command', decision: 'D-441' }], stop: { reason: QUESTION_AGENT, code: OUTSIDE_TOUCHES, blocker: PLAIN, paths: [FREE, missing], widen: [FREE, missing] } })
  })

  it('a refused record and an old free line open a wait with the raw text and the reasons', async () => {
    const twoFaults = JSON.stringify({ ...questionRecord(PLAIN), kind: 'no-such-kind', recommended: 3 })
    const cases: [string, string[]][] = [
      [FREE_LINE, [NOT_A_RECORD]],
      [`may the card grow ${LINES_ROW} 4→5?`, [NOT_A_RECORD]],
      [twoFaults, ['question.kind: expected a known kind', 'question.recommended: 3 is not one of the 2 options']],
      [writtenQuestion(PLAIN, { kind: 'ratchet-growth' }), ['question.rows: the kind ratchet-growth names the rows']],
      [writtenQuestion(PLAIN, { kind: 'ratchet-growth', rows: [DEBT_ROW, UNKNOWN_ROW] }), [`question.rows[1]: ${UNKNOWN_ROW} is not a row of ${RATCHET_FILE.path}`]],
      [writtenQuestion(PLAIN, { rows: [UNKNOWN_ROW] }), [`question.rows[0]: ${UNKNOWN_ROW} is not a row of ${RATCHET_FILE.path}`]],
    ]
    for (const [raw, reasons] of cases) {
      const round = await answering(raw)
      expect(round, raw).toMatchObject({ sessions: 1, widened: [], stops: 1, stop: { reason: QUESTION_OWNER } })
      expect(round.stop, raw).not.toHaveProperty('questions')
      expect(round.waits, raw).toHaveLength(1)
      for (const part of [raw, ...reasons])
        expect(round.waits[0]!.text, raw).toContain(part)
    }
  })

  it('a row is refused when the ratchet of the tree is missing or no object', () => {
    const asked = writtenQuestion(PLAIN, { kind: 'ratchet-growth', rows: [DEBT_ROW] })
    const worktree = scratch()
    const unread = { refused: { raw: asked, reasons: [`question.rows: ${RATCHET_FILE.path} of the tree could not be read`], owners: true } }
    expect(answerQuestion(asked, { ...BY, worktree })).toEqual(unread)
    mkdirSync(path.join(worktree, path.dirname(RATCHET_FILE.path)))
    writeFileSync(path.join(worktree, RATCHET_FILE.path), '[]')
    expect(answerQuestion(asked, { ...BY, worktree })).toEqual(unread)
  })

  it('growth of a debt row is refused by the rows of the record', async () => {
    const asked = writtenQuestion(PLAIN, { kind: 'ratchet-growth', rows: [DEBT_ROW] })
    const refused = await answering(asked)
    expect(refused).toMatchObject({ waits: [], stop: { reason: QUESTION_AGENT, detail: ratchetRefusal(CARD, [DEBT_ROW], PLAIN), questions: [expect.objectContaining({ rows: [DEBT_ROW] })] } })

    const repeated = await answering(asked, writtenQuestion('another wording', { kind: 'ratchet-growth', rows: [DEBT_ROW] }))
    expect(repeated).toMatchObject({ waits: [], sessions: 2, stop: { reason: 'fault', detail: refusalRepeatedLine(CARD, [DEBT_ROW], 'another wording') } })
    expect(repeated.prompts[1]).toContain(ratchetRefusal(CARD, [DEBT_ROW], PLAIN))

    const another = await answering(asked, writtenQuestion(PLAIN, { kind: 'ratchet-growth', rows: [DEBT_ROW, LINES_ROW] }))
    expect(another.stop).toMatchObject({ reason: QUESTION_AGENT, detail: ratchetRefusal(CARD, [DEBT_ROW, LINES_ROW], PLAIN) })

    const named = await answering(writtenQuestion(PLAIN, { rows: [DEBT_ROW] }))
    expect(named.stop).toMatchObject({ reason: QUESTION_AGENT, detail: PLAIN })
  })

  it('only the rows of stored growth records count as refused', () => {
    const growth = questionRecord(PLAIN, { kind: 'ratchet-growth', rows: [DEBT_ROW] })
    expect(growthIn([growth, questionRecord(PLAIN, { rows: [LINES_ROW] }), { rows: [LINES_ROW] }])).toEqual([DEBT_ROW])
    expect(growthIn(undefined)).toEqual([])
  })

  it('the example in the answer prompt is a record the contract accepts', () => {
    const card = { session: SESSION, worktree: '/tree', branch: 'feat/card' }
    const lease: Lease = { taskKey: 'answer:3108', queue: 'answer', cardId: CARD, pr: null, head: null, leaseGen: 1, actor: 'worker:answer:worker-1' }
    const file = '/answers/question'
    const prompts = [
      windowGateRule(card, { prepush: [], handoffWrite: null, codeMatrix: null }, file),
      mergePrompt(lease, card, { problem: 'conflicts', task: 'resolve it' }, questionRule(file)),
      unselectedWitnessPrompt(lease, card, [], file),
    ]
    for (const prompt of prompts) {
      expect(parseQuestion(exampleIn(prompt))).toEqual({ record: QUESTION_EXAMPLE })
      expect(prompt).toContain(`to ${file}`)
      expect(prompt).not.toContain('one line, to')
      for (const kind of Object.keys(QUESTION_KINDS))
        expect(prompt).toContain(kind)
    }
    expect(answerQuestion(JSON.stringify(QUESTION_EXAMPLE), BY)).toEqual({ record: { ...QUESTION_EXAMPLE, id: BY.id, card: CARD } })
  })

  it('each question the bus builds is a record the contract accepts, of a kind that is not widened', () => {
    const built = [unmergedQuestion(BY, 'feat/card', 'conflicts in a.ts', [FREE]), unresolvedImportRecord(BY, 'a missing import'), startOverLineQuestion(BY, 'over the line')]
    const records = built.map(asked => 'record' in asked ? asked.record : null)
    expect(records.map(parseQuestion)).toEqual(built)
    expect(records).toEqual([
      expect.objectContaining({ kind: 'agent-question', id: BY.id, card: CARD, paths: [FREE], text: 'merging a fresh origin/main into feat/card conflicts in a.ts and the answer session did not resolve it' }),
      expect.objectContaining({ kind: 'agent-question', paths: [], text: 'a missing import' }),
      expect.objectContaining({ kind: 'agent-question', paths: [], text: 'over the line' }),
    ])
  })

  it('a question a standing decision settles goes to the window under its number and opens no owner wait', async () => {
    const joins = writtenQuestion(PLAIN, { kind: 'owner-kept-decision', paths: [SUITE, PACK, PACK_EDITS] })
    const settled = await answeringUnder([1251], joins)
    expect(settled.stop).toMatchObject({ reason: QUESTION_AGENT, questions: [expect.objectContaining({ decision: 'D-1251' })] })
    expect(settled.waits).toEqual([])
    const asked = await answering(joins)
    expect(asked.stop).toMatchObject({ reason: QUESTION_OWNER })
    expect(asked.waits).toHaveLength(1)
  })

  it('an empty question file asks nothing, and a stop with no path to widen carries only its record', () => {
    const file = path.join(scratch(), 'question')
    expect(writtenQuestionIn(file)).toBeNull()
    writeFileSync(file, ' \n')
    expect(writtenQuestionIn(file)).toBeNull()
    expect(windowStop(questionRecord(PLAIN), [])).toEqual({ questions: [questionRecord(PLAIN)] })
  })

  it('the reader of answer questions takes no database', () => {
    const source = readFileSync(path.join(import.meta.dirname, '../../nodes/answer/answer-questions.ts'), 'utf8')
    expect(source).not.toMatch(/node:sqlite|DatabaseSync/)
  })
})
