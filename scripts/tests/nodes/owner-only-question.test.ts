import type { MergeBench } from '../bus/merge-bench.js'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { CARD_ADMITTED, CARD_STARTED, CARD_STOPPED, OWNER_WAIT_OPENED, QUESTION_AGENT, SHARD_ISSUED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { RATCHET_FILE } from '../../core/layout/factory-paths.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { ownerQuestionPath } from '../../nodes/answer/answer-prompts.js'
import { claudeAnswerer } from '../../nodes/answer/answerer.js'
import { GATE_BUS_ONLY_SHRINKS, RATCHET_ONLY_FALLS, ratchetRefusal, refusalRepeatedLine } from '../../nodes/answer/derived-refusal.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { AnswerExecutorOnTheFake as AnswerExecutor } from '../bus/answer-detection.js'
import { busOnFakeStore } from '../bus/bus-fake.js'
import { sha } from '../bus/github-fake.js'
import { cardTransitionsOnTheFake, eventsOf, mergeBench } from '../bus/merge-bench.js'
import { claudeClient } from '../client/claude-client.js'
import { growthOf, questionRecord, writtenQuestion } from './question-report.js'

const { appendEvent, leaseNext } = busOnFakeStore(DatabaseSync, Rejection)

const CARD = 1843
const CARD_SESSION = 'card-session-1843'
const ROW = 'boundary:session->window'
const GATE_BUS = 'gate:bus'
const FIRST_ASK = `the move needs ${ROW} 4→5 in contract/ratchet.json; may the card grow it?`
const REWORDED_ASK = `may contract/ratchet.json raise ${ROW} from 4 to 5 for the moved import?`
const PLAIN_QUESTION = 'which of the two readings of the brief does the card mean?'

const benches: MergeBench[] = []
const roots: string[] = []

afterEach(() => {
  for (const made of benches.splice(0))
    made.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

interface Card {
  made: MergeBench
  sessions: () => number
  prompts: string[]
  stopOnTheAgent: (question: string, rows?: string[]) => void
  asks: (question: string, rows?: string[]) => Promise<unknown>
  nextAnswer: () => unknown
}

const NEW_WITNESS = 'scripts/tests/bus/a-new-witness.test.ts'
const WITNESSED_BODY = `#${CARD} a-card [implement/bus/S/cheap/auto] · depends — · blocks —\n\nwitnesses: ${JSON.stringify([{ id: 'W1', run: `pnpm exec vitest run ${NEW_WITNESS}`, test: null, head: 'pass', base: 'fail', proves: 'the new witness' }])}`

async function askedUnderAShard(question: string, rows: string[]): Promise<{ outcome: unknown, waits: unknown[] }> {
  const card = startedCard(true)
  card.stopOnTheAgent(PLAIN_QUESTION)
  const outcome = await card.asks(question, rows)
  return { outcome, waits: eventsOf(card.made.db, OWNER_WAIT_OPENED) }
}

function startedCard(witnessed = false): Card {
  const made = mergeBench()
  benches.push(made)
  const trees = mkdtempSync(path.join(tmpdir(), 'owner-only-question-'))
  roots.push(trees)
  const worktree = path.join(trees, `mc-${CARD}`)
  mkdirSync(path.join(worktree, path.dirname(RATCHET_FILE.path)), { recursive: true })
  writeFileSync(path.join(worktree, RATCHET_FILE.path), JSON.stringify({ [ROW]: 4, [GATE_BUS]: 659 }))
  const answers = path.join(trees, 'answers')
  const ts = (): string => made.clock.now().toISOString()
  const body = witnessed ? { bodySha: 'body-1', text: WITNESSED_BODY } : {}
  appendEvent(made.db, { ts: ts(), type: CARD_ADMITTED, actor: 'policy', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${CARD}`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${CARD}`, ...body }, legacy: false })
  if (witnessed) {
    mkdirSync(path.join(worktree, path.dirname(NEW_WITNESS)), { recursive: true })
    writeFileSync(path.join(worktree, NEW_WITNESS), '')
    const until = new Date(made.clock.now().getTime() + 3_600_000).toISOString()
    appendEvent(made.db, { ts: ts(), type: SHARD_ISSUED, actor: 'owner', cardId: null, pr: null, head: null, dedupeKey: `${SHARD_ISSUED}:shard-1`, payload: { id: 'shard-1', by: 'window', scope: 'merge', until, window: true }, legacy: false })
  }
  appendEvent(made.db, { ts: ts(), type: CARD_STARTED, actor: 'worker:launch:launch-1', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${CARD}`, payload: { session: CARD_SESSION, worktree, branch: `feat/card-${CARD}`, base: sha('1') }, legacy: false })
  let stops = 0
  let sessions = 0
  const prompts: string[] = []
  const stopOnTheAgent = (question: string, rows: string[] = []): void => {
    stops += 1
    appendEvent(made.db, { ts: ts(), type: CARD_STOPPED, actor: 'worker:launch:launch-1', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:${CARD}:agent-${stops}`, payload: { reason: QUESTION_AGENT, detail: question, questions: [questionRecord(question, growthOf(rows))] }, legacy: false })
    made.tick()
  }
  const asks = async (question: string, rows: string[] = []): Promise<unknown> => {
    const lease = leaseNext(made.db, pullRequests(made.db), ts(), 'answer', 'worker:answer:worker-1')!
    const answerer = claudeAnswerer(answers, {
      client: claudeClient,
      cardText: () => null,
      available: () => true,
      remoteHead: () => sha('a'),
      spawn: async (run) => {
        sessions += 1
        prompts.push(run.argv.join('\n'))
        writeFileSync(ownerQuestionPath(answers, CARD_SESSION, lease.leaseGen), writtenQuestion(question, growthOf(rows)))
        return 0
      },
      newSession: () => CARD_SESSION,
      now: Date.now,
      publish: () => {},
    })
    const executor = new AnswerExecutor({ cards: cardTransitionsOnTheFake(), silentMs: SILENT_MS, db: made.db, answerer, ownerMerges: () => '', clock: made.clock.now, trees: { home: trees, exists: existsSync, branchOf: pr => `feat/card-${pr}`, recreate: () => {}, bringTo: () => {} }, dirty: () => false, liveSession: () => null })
    const outcome = await executor.answer(lease)
    made.tick()
    return outcome
  }
  const nextAnswer = (): unknown => leaseNext(made.db, pullRequests(made.db), made.clock.now().toISOString(), 'answer', 'worker:answer:worker-1')
  return { made, sessions: () => sessions, prompts, stopOnTheAgent, asks, nextAnswer }
}

describe('a question the decisions in force answer is refused by the bus, not asked of the owner', () => {
  it('a question asking a ratchet row to grow is refused under D-1019 and opens no owner wait', async () => {
    const card = startedCard()
    card.stopOnTheAgent(PLAIN_QUESTION)

    expect(await card.asks(FIRST_ASK, [ROW])).toMatchObject({ kind: 'stopped', reason: QUESTION_AGENT, detail: ratchetRefusal(CARD, [ROW], FIRST_ASK) })
    expect(eventsOf(card.made.db, CARD_STOPPED).map(stop => stop.reason)).toEqual([QUESTION_AGENT, QUESTION_AGENT])
    expect(eventsOf(card.made.db, OWNER_WAIT_OPENED)).toEqual([])
    expect(card.nextAnswer()).not.toBeNull()
  })

  it('a refused growth goes to its answer round as the refusal, and asked again in other words it ends the rounds', async () => {
    const card = startedCard()
    card.stopOnTheAgent(ratchetRefusal(CARD, [ROW], FIRST_ASK), [ROW])

    expect(await card.asks(REWORDED_ASK, [ROW])).toMatchObject({ kind: 'stopped', reason: 'fault', detail: refusalRepeatedLine(CARD, [ROW], REWORDED_ASK) })
    expect(card.sessions()).toBe(1)
    expect(card.prompts[0]).toContain(ratchetRefusal(CARD, [ROW], FIRST_ASK))
    expect(eventsOf(card.made.db, OWNER_WAIT_OPENED)).toEqual([])
    expect(card.nextAnswer()).toBeNull()
  })

  it('the refusal a round carries is not refused again', async () => {
    const refusal = ratchetRefusal(CARD, [ROW], FIRST_ASK)
    const card = startedCard()
    card.stopOnTheAgent(refusal, [ROW])

    expect(await card.asks(PLAIN_QUESTION)).toMatchObject({ kind: 'stopped', reason: QUESTION_AGENT, detail: PLAIN_QUESTION })
    expect(card.prompts[0]).toContain(refusal)
  })

  it('the words of a growth with no rows in the record are no growth', async () => {
    const card = startedCard()
    card.stopOnTheAgent(PLAIN_QUESTION)

    expect(await card.asks(FIRST_ASK)).toMatchObject({ kind: 'stopped', reason: QUESTION_AGENT, detail: FIRST_ASK })
  })

  it('a gate:bus growth question opens no owner wait and its refusal names D-1002', async () => {
    const question = 'may the card take one more test file for its new witness?'
    const refusal = ratchetRefusal(CARD, [GATE_BUS], question)
    const { outcome, waits } = await askedUnderAShard(question, [GATE_BUS])
    expect(waits).toEqual([])
    expect(outcome).toMatchObject({ kind: 'stopped', reason: QUESTION_AGENT, detail: refusal })
    expect(refusal).toContain(GATE_BUS_ONLY_SHRINKS)
    expect(refusal).toContain('cut the test\'s edge to the bus core or run the witness on the bus fake')
  })

  it('a boundary row refusal names D-1019 and the nearest allowed home', () => {
    const intoARoot = ratchetRefusal(CARD, ['boundary:window->composition-root'], 'may it grow?')
    expect(intoARoot).toContain(RATCHET_ONLY_FALLS)
    expect(intoARoot).toContain('a non-root module of the same owner as that root')
    expect(ratchetRefusal(CARD, [ROW], FIRST_ASK)).toContain('a module session may use')
  })

  it('another question after a plain stop stays with the agent', async () => {
    const card = startedCard()
    card.stopOnTheAgent(PLAIN_QUESTION)

    expect(await card.asks('does the second reading keep the first test?')).toMatchObject({ kind: 'stopped', reason: QUESTION_AGENT })
    expect(eventsOf(card.made.db, OWNER_WAIT_OPENED)).toEqual([])
  })
})
