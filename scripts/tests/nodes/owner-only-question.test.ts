import type { MergeBench } from '../bus/merge-bench.js'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { CARD_ADMITTED, CARD_STARTED, CARD_STOPPED, OWNER_WAIT_OPENED, QUESTION_AGENT, SHARD_ISSUED } from '../../core/events.js'
import { all as pullRequests } from '../../core/pr-readings.js'
import { Rejection } from '../../core/stored-event.js'
import { AnswerExecutor } from '../../nodes/answer/answer-executor.js'
import { claudeAnswerer, ownerQuestionPath } from '../../nodes/answer/answerer.js'
import { GATE_BUS_ONLY_SHRINKS, RATCHET_ONLY_FALLS, ratchetRefusal, ratchetRowsAskedToGrow, refusalRepeatedLine } from '../../nodes/answer/derived-refusal.js'
import { cardTransitions } from '../../supervisor/composition.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { busOnFakeStore } from '../bus/bus-fake.js'
import { sha } from '../bus/github-fake.js'
import { eventsOf, mergeBench } from '../bus/merge-bench.js'
import { claudeClient } from '../client/claude-client.js'

const { appendEvent, leaseNext } = busOnFakeStore(DatabaseSync, Rejection)

const CARD = 1843
const CARD_SESSION = 'card-session-1843'
const ROW = 'boundary:session->window'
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
  stopOnTheAgent: (question: string) => void
  asks: (question: string) => Promise<unknown>
  nextAnswer: () => unknown
}

const NEW_WITNESS = 'scripts/tests/bus/a-new-witness.test.ts'
const WITNESSED_BODY = `#${CARD} a-card [implement/bus/S/cheap/auto] · depends — · blocks —\n\nwitnesses: ${JSON.stringify([{ id: 'W1', run: `pnpm exec vitest run ${NEW_WITNESS}`, test: null, head: 'pass', base: 'fail', proves: 'the new witness' }])}`

async function askedUnderAShard(question: string): Promise<{ outcome: unknown, waits: unknown[] }> {
  const card = startedCard(true)
  card.stopOnTheAgent(PLAIN_QUESTION)
  const outcome = await card.asks(question)
  return { outcome, waits: eventsOf(card.made.db, OWNER_WAIT_OPENED) }
}

function startedCard(witnessed = false): Card {
  const made = mergeBench()
  benches.push(made)
  const trees = mkdtempSync(path.join(tmpdir(), 'owner-only-question-'))
  roots.push(trees)
  const worktree = path.join(trees, `mc-${CARD}`)
  mkdirSync(worktree)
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
  const stopOnTheAgent = (question: string): void => {
    stops += 1
    appendEvent(made.db, { ts: ts(), type: CARD_STOPPED, actor: 'worker:launch:launch-1', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:${CARD}:agent-${stops}`, payload: { reason: QUESTION_AGENT, detail: question }, legacy: false })
    made.tick()
  }
  const asks = async (question: string): Promise<unknown> => {
    const lease = leaseNext(made.db, pullRequests(made.db), ts(), 'answer', 'worker:answer:worker-1')!
    const answerer = claudeAnswerer(answers, {
      client: claudeClient,
      cardText: () => null,
      available: () => true,
      remoteHead: () => sha('a'),
      spawn: async (run) => {
        sessions += 1
        prompts.push(run.argv.join('\n'))
        writeFileSync(ownerQuestionPath(answers, CARD_SESSION, lease.leaseGen), `${question}\n`)
        return 0
      },
      newSession: () => CARD_SESSION,
      publish: () => {},
    })
    const executor = new AnswerExecutor({ cards: cardTransitions(), silentMs: SILENT_MS, db: made.db, answerer, ownerMerges: () => '', clock: made.clock.now, trees: { home: trees, exists: existsSync, branchOf: pr => `feat/card-${pr}`, recreate: () => {}, bringTo: () => {} }, dirty: () => false, liveSession: () => null })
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

    expect(await card.asks(FIRST_ASK)).toMatchObject({ kind: 'stopped', reason: QUESTION_AGENT, detail: ratchetRefusal(CARD, [ROW], FIRST_ASK) })
    expect(eventsOf(card.made.db, CARD_STOPPED).map(stop => stop.reason)).toEqual([QUESTION_AGENT, QUESTION_AGENT])
    expect(eventsOf(card.made.db, OWNER_WAIT_OPENED)).toEqual([])
    expect(card.nextAnswer()).not.toBeNull()
  })

  it('a growth ask the card stopped on goes to its answer round as the refusal, and asked again it ends the rounds', async () => {
    const card = startedCard()
    card.stopOnTheAgent(FIRST_ASK)

    expect(await card.asks(REWORDED_ASK)).toMatchObject({ kind: 'stopped', reason: 'fault', detail: refusalRepeatedLine(CARD, [ROW], REWORDED_ASK) })
    expect(card.sessions()).toBe(1)
    expect(card.prompts[0]).toContain(ratchetRefusal(CARD, [ROW], FIRST_ASK))
    expect(eventsOf(card.made.db, OWNER_WAIT_OPENED)).toEqual([])
    expect(card.nextAnswer()).toBeNull()
  })

  it('the refusal a round carries is not refused again', async () => {
    const refusal = ratchetRefusal(CARD, [ROW], FIRST_ASK)
    const card = startedCard()
    card.stopOnTheAgent(refusal)

    expect(await card.asks(PLAIN_QUESTION)).toMatchObject({ kind: 'stopped', reason: QUESTION_AGENT, detail: PLAIN_QUESTION })
    expect(card.prompts[0]).toContain(refusal)
    expect(ratchetRowsAskedToGrow(refusal)).toEqual([])
  })

  it('a ratchet row is asked to grow only when the question names a growth', () => {
    expect(ratchetRowsAskedToGrow(FIRST_ASK)).toEqual([ROW])
    expect(ratchetRowsAskedToGrow(REWORDED_ASK)).toEqual([ROW])
    expect(ratchetRowsAskedToGrow(`${ROW} 5→4, the import left`)).toEqual([])
    expect(ratchetRowsAskedToGrow(PLAIN_QUESTION)).toEqual([])
    expect(ratchetRowsAskedToGrow(`grow lines:scripts/board/board-page.ts. to 1941?`)).toEqual(['lines:scripts/board/board-page.ts'])
    expect(ratchetRowsAskedToGrow('may contract/ratchet.json raise gate:bus to 647?')).toEqual(['gate:bus'])
    expect(ratchetRowsAskedToGrow('gate:bus 648→647 after the cure')).toEqual([])
  })

  it('a gate:bus growth question opens no owner wait and its refusal names D-1002', async () => {
    for (const question of ['the new witness file grows gate:bus 659→660 in contract/ratchet.json; may the card grow it?', 'may the card grow gate:bus for the new witness file?']) {
      const refusal = ratchetRefusal(CARD, ['gate:bus'], question)
      const { outcome, waits } = await askedUnderAShard(question)
      expect(waits, question).toEqual([])
      expect(outcome, question).toMatchObject({ kind: 'stopped', reason: QUESTION_AGENT, detail: refusal })
      expect(refusal).toContain(GATE_BUS_ONLY_SHRINKS)
      expect(refusal).toContain('cut the test\'s edge to the bus core or run the witness on the bus fake')
    }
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
