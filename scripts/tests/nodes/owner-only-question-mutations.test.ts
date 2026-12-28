import type { Question } from '../../core/ports/question.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { CARD_ADMITTED, CARD_STARTED, CARD_STOPPED, OWNER_WAIT_CLOSED, OWNER_WAIT_OPENED, POLICY_DENIED, QUESTION_AGENT, QUESTION_OWNER } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { RATCHET_FILE } from '../../core/layout/factory-paths.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { ownerQuestionPath } from '../../nodes/answer/answer-prompts.js'
import { claudeAnswerer } from '../../nodes/answer/answerer.js'
import { DERIVED_REFUSAL_MARK, RATCHET_ONLY_FALLS, ratchetRefusal, ratchetRowRoute, refusalRepeatedLine, refusedAgain } from '../../nodes/answer/derived-refusal.js'
import { cardDecisionCommand } from '../../policy/shards.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { AnswerExecutorOnTheFake as AnswerExecutor } from '../bus/answer-detection.js'
import { busOnFakeStore, decisionEventReadsOnFakeStore, openOwnerWaitOnFakeStore } from '../bus/bus-fake.js'
import { recordDecision } from '../bus/decisions-on.js'
import { sha } from '../bus/github-fake.js'
import { cardTransitionsOnTheFake, eventsOf, mergeBench } from '../bus/merge-bench.js'
import { claudeClient } from '../client/claude-client.js'
import { growthOf, questionRecord, writtenQuestion } from './question-report.js'

const DECISION_EVENT_READS = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)
const { appendEvent, leaseNext } = busOnFakeStore(DatabaseSync, Rejection)
const openOwnerWait = openOwnerWaitOnFakeStore(Rejection)

const CARD = 1879
const CARD_SESSION = 'card-session-1879'
const ROW = 'boundary:session->window'
const OTHER_ROW = 'lines:scripts/board/board-page.ts'
const ASK = `the move needs ${ROW} 4→5 in contract/ratchet.json; may the card grow it?`
const OTHER_ASK = `may the card grow ${OTHER_ROW} to 1941?`
const BOTH_ASK = `the move needs ${ROW} 4→5 and ${OTHER_ROW} 1940→1941; may the card grow both?`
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
  stopOnTheAgent: (question: string, change?: Partial<Question>) => void
  asks: (question: string, change?: Partial<Question>) => Promise<unknown>
  decide: (decisionId: number) => void
  nextAnswer: () => unknown
}

function startedCard(before: (made: MergeBench) => void = () => {}): Card {
  const made = mergeBench()
  benches.push(made)
  before(made)
  const trees = mkdtempSync(path.join(tmpdir(), 'owner-only-question-mutations-'))
  roots.push(trees)
  const worktree = path.join(trees, `mc-${CARD}`)
  mkdirSync(path.join(worktree, path.dirname(RATCHET_FILE.path)), { recursive: true })
  writeFileSync(path.join(worktree, RATCHET_FILE.path), JSON.stringify({ [ROW]: 4, [OTHER_ROW]: 1940 }))
  const answers = path.join(trees, 'answers')
  const ts = (): string => made.clock.now().toISOString()
  appendEvent(made.db, { ts: ts(), type: CARD_ADMITTED, actor: 'policy', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${CARD}`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${CARD}` }, legacy: false })
  appendEvent(made.db, { ts: ts(), type: CARD_STARTED, actor: 'worker:launch:launch-1', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${CARD}`, payload: { session: CARD_SESSION, worktree, branch: `feat/card-${CARD}`, base: sha('1') }, legacy: false })
  let stops = 0
  let sessions = 0
  const prompts: string[] = []
  const stopOnTheAgent = (question: string, change: Partial<Question> = {}): void => {
    stops += 1
    appendEvent(made.db, { ts: ts(), type: CARD_STOPPED, actor: 'worker:launch:launch-1', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:${CARD}:agent-${stops}`, payload: { reason: QUESTION_AGENT, detail: question, questions: [questionRecord(question, change)] }, legacy: false })
    made.tick()
  }
  const asks = async (question: string, change: Partial<Question> = {}): Promise<unknown> => {
    const lease = leaseNext(made.db, pullRequests(made.db), ts(), 'answer', 'worker:answer:worker-1')!
    const answerer = claudeAnswerer(answers, {
      client: claudeClient,
      cardText: () => null,
      available: () => true,
      remoteHead: () => sha('a'),
      spawn: async (run) => {
        sessions += 1
        prompts.push(run.argv.join('\n'))
        writeFileSync(ownerQuestionPath(answers, CARD_SESSION, lease.leaseGen), writtenQuestion(question, change))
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
  const decide = (decisionId: number): void => {
    recordDecision(made.db, { ts: ts(), decisionId, text: `#${CARD}: the row may not grow; move the import instead`, cards: [CARD] }, DECISION_EVENT_READS)
    made.tick()
    made.tick()
  }
  const nextAnswer = (): unknown => leaseNext(made.db, pullRequests(made.db), ts(), 'answer', 'worker:answer:worker-1')
  return { made, sessions: () => sessions, prompts, stopOnTheAgent, asks, decide, nextAnswer }
}

function openedWaits(card: Card): string[] {
  return eventsOf(card.made.db, OWNER_WAIT_OPENED).map(wait => String(wait.text))
}

const GROWTH = growthOf([ROW])

function openWaitOf(made: MergeBench): string {
  return openOwnerWait(made.db, made.clock.now().toISOString(), 'policy', { need: 'decision', text: 'may the card go on?', command: cardDecisionCommand(CARD), card: CARD })
}

function closeWait(made: MergeBench, wait: string): string {
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: OWNER_WAIT_CLOSED, actor: 'owner', cardId: null, pr: null, head: null, dedupeKey: `${OWNER_WAIT_CLOSED}:${wait}:1`, payload: { id: wait, answer: 'go on', request: 1 }, legacy: false })
  made.tick()
  return wait
}

function closedWaitOf(card: Card): string {
  return closeWait(card.made, openWaitOf(card.made))
}

function deniedOn(made: MergeBench, reason: string, wait: string): void {
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: POLICY_DENIED, actor: 'policy', cardId: CARD, pr: null, head: null, dedupeKey: `${POLICY_DENIED}:${reason}:${wait}`, payload: { command: 'answer', kind: 'technical', reason, detail: `the answer session named ${wait}, already closed; no owner question is written` }, legacy: false })
  made.tick()
}

describe('a question that names an owner decision', () => {
  it.each(['card-recut', 'owner-kept-decision'] as const)('an answer question that asks for a re-cut or names a decision the owner kept opens an owner wait on its first occurrence: %s', async (kind) => {
    const card = startedCard()
    const question = 'which of the two parts lands first?'
    card.stopOnTheAgent(PLAIN_QUESTION)

    expect(await card.asks(question, { kind })).toMatchObject({ kind: 'stopped', reason: QUESTION_OWNER, detail: question })

    expect(openedWaits(card)).toEqual([expect.stringContaining(question)])
    expect(card.nextAnswer()).toBeNull()
    expect(card.sessions()).toBe(1)
  })

  it('a second question on the same closed wait opens an owner wait and is not denied again', async () => {
    const card = startedCard()
    const question = `allow ${closedWaitOf(card)}?`
    card.stopOnTheAgent(PLAIN_QUESTION)
    expect(await card.asks(question)).toMatchObject({ kind: 'denied', denial: { reason: 'closed_wait' } })

    expect(await card.asks(question)).toMatchObject({ kind: 'stopped', reason: QUESTION_OWNER, detail: question })

    expect(openedWaits(card)).toHaveLength(2)
    expect(eventsOf(card.made.db, POLICY_DENIED)).toHaveLength(1)
  })

  it('a question on another closed wait is denied once of its own', async () => {
    const card = startedCard()
    const first = closedWaitOf(card)
    const second = closedWaitOf(card)
    card.stopOnTheAgent(PLAIN_QUESTION)
    await card.asks(`allow ${first}?`)

    expect(await card.asks(`allow ${first} and ${second}?`)).toMatchObject({ kind: 'denied', denial: { reason: 'closed_wait' } })
  })

  it('a closed_wait denial from before the last admission does not count, so the question is denied again', async () => {
    let wait = ''
    const card = startedCard((made) => {
      wait = closeWait(made, openWaitOf(made))
      deniedOn(made, 'closed_wait', wait)
    })
    card.stopOnTheAgent(PLAIN_QUESTION)

    expect(await card.asks(`allow ${wait}?`)).toMatchObject({ kind: 'denied', denial: { reason: 'closed_wait' } })
  })

  it('a denial of another reason that names the wait does not count, so the first closed-wait question is denied', async () => {
    const card = startedCard()
    const wait = closedWaitOf(card)
    deniedOn(card.made, 'repeated_stop', wait)
    card.stopOnTheAgent(PLAIN_QUESTION)

    expect(await card.asks(`allow ${wait}?`)).toMatchObject({ kind: 'denied', denial: { reason: 'closed_wait' } })
  })

  it('a wait only quoted in an earlier denied question, open then, is denied once it is closed', async () => {
    const card = startedCard()
    const closed = closedWaitOf(card)
    const open = openWaitOf(card.made)
    card.stopOnTheAgent(PLAIN_QUESTION)
    expect(await card.asks(`allow ${closed} and ${open}?`)).toMatchObject({ kind: 'denied', denial: { reason: 'closed_wait' } })
    closeWait(card.made, open)

    expect(await card.asks(`allow ${open}?`)).toMatchObject({ kind: 'denied', denial: { reason: 'closed_wait' } })
  })

  it('the words of an owner decision in a question of the window open no owner wait', async () => {
    const card = startedCard()
    card.stopOnTheAgent(PLAIN_QUESTION)
    const question = 'may the card be re-cut in two? The owner kept this decision.'

    expect(await card.asks(question)).toMatchObject({ kind: 'stopped', reason: QUESTION_AGENT, detail: question })
    expect(openedWaits(card)).toEqual([])
  })
})

describe('the derived ratchet refusal, member by member', () => {
  it('a ratchet question a decision bound to the card already answered runs the round without the refusal', async () => {
    const card = startedCard()
    card.stopOnTheAgent(ASK, GROWTH)
    card.decide(1879)

    expect(await card.asks(ASK, GROWTH)).toMatchObject({ kind: 'denied', denial: { reason: 'repeated_stop' } })

    expect(card.sessions()).toBe(1)
    expect(card.prompts[0]).not.toContain(DERIVED_REFUSAL_MARK)
    expect(openedWaits(card)).toEqual([])
  })

  it('a question naming two rows is refused with the route of each row', async () => {
    const card = startedCard()
    card.stopOnTheAgent(PLAIN_QUESTION)

    expect(await card.asks(BOTH_ASK, growthOf([ROW, OTHER_ROW]))).toMatchObject({ kind: 'stopped', reason: QUESTION_AGENT, detail: ratchetRefusal(CARD, [ROW, OTHER_ROW], BOTH_ASK) })
    for (const row of [ROW, OTHER_ROW])
      expect(ratchetRefusal(CARD, [ROW, OTHER_ROW], BOTH_ASK)).toContain(ratchetRowRoute(row))
    expect(ratchetRowRoute(OTHER_ROW)).toContain('a new file of the owning module')
    expect(openedWaits(card)).toEqual([])
  })

  it('an ask repeated after its refusal ends the answer rounds on a fault stop, so the sessions are bounded', async () => {
    const card = startedCard()
    card.stopOnTheAgent(PLAIN_QUESTION)
    expect(await card.asks(ASK, GROWTH)).toMatchObject({ kind: 'stopped', reason: QUESTION_AGENT, detail: ratchetRefusal(CARD, [ROW], ASK) })

    expect(await card.asks(ASK, GROWTH)).toMatchObject({ kind: 'stopped', reason: 'fault', detail: refusalRepeatedLine(CARD, [ROW], ASK) })

    expect(card.prompts[1]).toContain(ratchetRefusal(CARD, [ROW], ASK))
    expect(card.nextAnswer()).toBeNull()
    expect(card.sessions()).toBe(2)
    expect(openedWaits(card)).toEqual([])
  })

  it('a refusal followed by an ask for another row is refused, not ended', async () => {
    const card = startedCard()
    card.stopOnTheAgent(ratchetRefusal(CARD, [ROW], ASK), GROWTH)

    expect(await card.asks(OTHER_ASK, growthOf([OTHER_ROW]))).toMatchObject({ kind: 'stopped', reason: QUESTION_AGENT, detail: ratchetRefusal(CARD, [OTHER_ROW], OTHER_ASK) })
    expect(refusedAgain([ROW], [ROW])).toBe(true)
    expect(refusedAgain([], [ROW])).toBe(false)
    expect(refusedAgain([ROW], [ROW, OTHER_ROW])).toBe(false)
    expect(refusedAgain([ROW], [])).toBe(false)
  })

  it('a row that is not gate:bus, boundary or lines still names the decision and a route', () => {
    expect(ratchetRowRoute('overlaps:bus-read')).toContain(RATCHET_ONLY_FALLS)
    expect(ratchetRowRoute('overlaps:bus-read')).toContain('cut the edge or move the code to its owner')
  })
})
