import type { MergeBench } from '../bus/merge-bench.js'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { CARD_ADMITTED, CARD_STARTED, CARD_STOPPED, OWNER_WAIT_OPENED, QUESTION_AGENT } from '../../core/events.js'
import { all as pullRequests } from '../../core/pr-readings.js'
import { Rejection } from '../../core/stored-event.js'
import { AnswerExecutor } from '../../nodes/answer/answer-executor.js'
import { claudeAnswerer, ownerQuestionPath } from '../../nodes/answer/answerer.js'
import { DERIVED_REFUSAL_MARK, RATCHET_ONLY_FALLS, ratchetRefusal, ratchetRowRoute, ratchetRowsAskedToGrow, refusalRepeatedLine, refusedAgain } from '../../nodes/answer/derived-refusal.js'
import { recordDecision } from '../../policy/decisions/index.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { busOnFakeStore, decisionEventReadsOnFakeStore } from '../bus/bus-fake.js'
import { sha } from '../bus/github-fake.js'
import { cardTransitionsOnTheFake, eventsOf, mergeBench } from '../bus/merge-bench.js'
import { claudeClient } from '../client/claude-client.js'

const DECISION_EVENT_READS = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)
const { appendEvent, leaseNext } = busOnFakeStore(DatabaseSync, Rejection)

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
  stopOnTheAgent: (question: string) => void
  asks: (question: string) => Promise<unknown>
  decide: (decisionId: number) => void
  nextAnswer: () => unknown
}

function startedCard(): Card {
  const made = mergeBench()
  benches.push(made)
  const trees = mkdtempSync(path.join(tmpdir(), 'owner-only-question-mutations-'))
  roots.push(trees)
  const worktree = path.join(trees, `mc-${CARD}`)
  mkdirSync(worktree)
  const answers = path.join(trees, 'answers')
  const ts = (): string => made.clock.now().toISOString()
  appendEvent(made.db, { ts: ts(), type: CARD_ADMITTED, actor: 'policy', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${CARD}`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${CARD}` }, legacy: false })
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

const GROWTH_WORDS = ['grow', 'grows', 'growing', 'grown', 'growth', 'raise', 'raises', 'raising', 'bump', 'bumps', 'increase', 'increases', 'lift', 'рост', 'поднять']
const GROWTH_ARROWS = ['→', '->', '=>', '⟶']
const ROW_PREFIXES = ['boundary', 'law-gaps', 'lines-scope', 'lines', 'overlaps']

describe('the derived ratchet refusal, member by member', () => {
  it('a ratchet question a decision bound to the card already answered runs the round without the refusal', async () => {
    const card = startedCard()
    card.stopOnTheAgent(ASK)
    card.decide(1879)

    expect(await card.asks(ASK)).toMatchObject({ kind: 'denied', denial: { reason: 'repeated_stop' } })

    expect(card.sessions()).toBe(1)
    expect(card.prompts[0]).not.toContain(DERIVED_REFUSAL_MARK)
    expect(openedWaits(card)).toEqual([])
  })

  it('every growth word, arrow and row prefix is a growth the bus refuses', () => {
    const cases = [
      ...GROWTH_WORDS.map(word => ({ question: `${word} ${ROW} by one`, rows: [ROW] })),
      ...GROWTH_ARROWS.map(arrow => ({ question: `${ROW} 4${arrow}5`, rows: [ROW] })),
      ...ROW_PREFIXES.map(prefix => ({ question: `grow ${prefix}:scripts/a.ts by one`, rows: [`${prefix}:scripts/a.ts`] })),
    ]
    for (const { question, rows } of cases)
      expect(ratchetRowsAskedToGrow(question), question).toEqual(rows)
    for (const arrow of GROWTH_ARROWS)
      expect(ratchetRowsAskedToGrow(`${ROW} 5${arrow}4`), arrow).toEqual([])
  })

  it('a question naming two rows is refused with the route of each row', async () => {
    const card = startedCard()
    card.stopOnTheAgent(PLAIN_QUESTION)

    expect(await card.asks(BOTH_ASK)).toMatchObject({ kind: 'stopped', reason: QUESTION_AGENT, detail: ratchetRefusal(CARD, [ROW, OTHER_ROW], BOTH_ASK) })
    for (const row of [ROW, OTHER_ROW])
      expect(ratchetRefusal(CARD, [ROW, OTHER_ROW], BOTH_ASK)).toContain(ratchetRowRoute(row))
    expect(ratchetRowRoute(OTHER_ROW)).toContain('a new file of the owning module')
    expect(openedWaits(card)).toEqual([])
  })

  it('an ask repeated after its refusal ends the answer rounds on a fault stop, so the sessions are bounded', async () => {
    const card = startedCard()
    card.stopOnTheAgent(PLAIN_QUESTION)
    expect(await card.asks(ASK)).toMatchObject({ kind: 'stopped', reason: QUESTION_AGENT, detail: ratchetRefusal(CARD, [ROW], ASK) })

    expect(await card.asks(ASK)).toMatchObject({ kind: 'stopped', reason: 'fault', detail: refusalRepeatedLine(CARD, [ROW], ASK) })

    expect(card.prompts[1]).toContain(ratchetRefusal(CARD, [ROW], ASK))
    expect(card.nextAnswer()).toBeNull()
    expect(card.sessions()).toBe(2)
    expect(openedWaits(card)).toEqual([])
  })

  it('a refusal followed by an ask for another row is refused, not ended', async () => {
    const card = startedCard()
    card.stopOnTheAgent(ratchetRefusal(CARD, [ROW], ASK))

    expect(await card.asks(OTHER_ASK)).toMatchObject({ kind: 'stopped', reason: QUESTION_AGENT, detail: ratchetRefusal(CARD, [OTHER_ROW], OTHER_ASK) })
    expect(refusedAgain(ratchetRefusal(CARD, [ROW], ASK), [ROW])).toBe(true)
    expect(refusedAgain(ASK, [ROW])).toBe(false)
    expect(refusedAgain(ratchetRefusal(CARD, [ROW], ASK), [])).toBe(false)
  })

  it('a row that is not gate:bus, boundary or lines still names the decision and a route', () => {
    expect(ratchetRowRoute('overlaps:bus-read')).toContain(RATCHET_ONLY_FALLS)
    expect(ratchetRowRoute('overlaps:bus-read')).toContain('cut the edge or move the code to its owner')
  })
})
