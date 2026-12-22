import type { MergeBench } from '../bus/merge-bench.js'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { CARD_ADMITTED, CARD_STARTED, CARD_STOPPED, OWNER_WAIT_CLOSED, OWNER_WAIT_OPENED, POLICY_DENIED, QUESTION_AGENT, QUESTION_OWNER } from '../../core/events.js'
import { all as pullRequests } from '../../core/pr-readings.js'
import { Rejection } from '../../core/stored-event.js'
import { AnswerExecutor } from '../../nodes/answer/answer-executor.js'
import { claudeAnswerer, ownerQuestionPath } from '../../nodes/answer/answerer.js'
import { DERIVED_REFUSAL_MARK, RATCHET_ONLY_FALLS, ratchetRefusal, ratchetRowRoute, ratchetRowsAskedToGrow, refusalRepeatedLine, refusedAgain } from '../../nodes/answer/derived-refusal.js'
import { recordDecision } from '../../policy/decisions/index.js'
import { CARD_RECUT, cardDecisionCommand, OWNER_KEPT_DECISION, OWNER_PATH, ownerDecisionAsked, STOP_KINDS } from '../../policy/shards.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { busOnFakeStore, decisionEventReadsOnFakeStore, openOwnerWaitOnFakeStore } from '../bus/bus-fake.js'
import { sha } from '../bus/github-fake.js'
import { cardTransitionsOnTheFake, eventsOf, mergeBench } from '../bus/merge-bench.js'
import { claudeClient } from '../client/claude-client.js'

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
  stopOnTheAgent: (question: string) => void
  asks: (question: string) => Promise<unknown>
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

const RECUT_ASKS = ['the card needs a re-cut', 'may I recut it?', 'the owner cuts: re-cutting is due', 'split the card in two?', 'splitting this task is the way', 'may I split up card 7?', 'split #3035 by layer', 'should the card be split?', 'may #3035 now be split?', 'the card cannot be finished as written, it needs a re-cut', 'the card should be split', 'the card must be split', 'the card needs to be split', 'the task has to be split', 'the card should now be split', 'split the card to land the reader first', 'split the card before the merge?', 'split the card after the merge', 'split the card first', 'split the card so the reader lands first', 'split the card and the witness', 'split the card or keep it whole?', 'split the card now', 'split the card then merge both', 'splitting the card was the plan', 'splitting the card would help', 'splitting the card will help', 'split the card across two lanes', 'split the card along the layers', 'split the card per layer', 'split the card into two', 'split the card up by layer', 'a re-cut of the card']
const KEPT_ASKS = ['the owner kept this choice', 'the owner has kept it', 'the owner keeps it', 'the owner reserved it', 'the owner reserves it', 'it is kept by the owner', 'it is reserved for the owner', 'the owner must decide', 'the owner has to take it', 'the owner needs to choose', 'the owner should approve', 'it is the owner\'s', 'it stays the owner’s', 'it remains the owner\'s', 'this is for the owner to decide', 'for the owner to take', 'for the owner to choose', 'for the owner to approve']
const PLAIN_ASKS = [PLAIN_QUESTION, 'may I split the test file?', 'the owner merges it later', 'the card is long. The file may be split', 'may I split the card-hold.ts module?', 'may I split the card-automaton tests into two files?', 'may I split the card reader?', 'the card tests are long, may the file be split?', 'split the test file?', 'may I split card.ts?', 'the round-limit-recut test is red on main, may I fix it?', 'the recut-card fixture is stale']
const NO_PATH_IS_OWNED = (): boolean => false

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
  it.each(['may the card be re-cut in two?', 'which reading holds? The owner kept this decision.'])('an answer question that asks for a re-cut or names a decision the owner kept opens an owner wait on its first occurrence: %s', async (question) => {
    const card = startedCard()
    card.stopOnTheAgent(PLAIN_QUESTION)

    expect(await card.asks(question)).toMatchObject({ kind: 'stopped', reason: QUESTION_OWNER, detail: question })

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

  it('each phrase names its reason, and neither a negated sentence nor a plain question does', () => {
    for (const question of RECUT_ASKS)
      expect(ownerDecisionAsked(question, [], NO_PATH_IS_OWNED), question).toBe(CARD_RECUT)
    for (const question of KEPT_ASKS)
      expect(ownerDecisionAsked(question, [], NO_PATH_IS_OWNED), question).toBe(OWNER_KEPT_DECISION)
    for (const question of [...PLAIN_ASKS, 'the card needs no re-cut', 'the owner has not kept it, though the owner must decide nothing: it is never the owner\'s'])
      expect(ownerDecisionAsked(question, [], NO_PATH_IS_OWNED), question).toBeNull()
    expect(ownerDecisionAsked('this is not hard. The card needs a re-cut.', [], NO_PATH_IS_OWNED)).toBe(CARD_RECUT)
  })

  it('a kind the owner decides comes first, and a path counts only when the owner has it', () => {
    expect(ownerDecisionAsked('re-cut the card or edit architecture/owner-merges.md?', [], NO_PATH_IS_OWNED)).toBe('owner-merges')
    expect(ownerDecisionAsked(PLAIN_QUESTION, ['a.ts', 'b.ts'], file => file === 'b.ts')).toBe(OWNER_PATH)
    expect(ownerDecisionAsked(PLAIN_QUESTION, ['a.ts'], file => file === 'b.ts')).toBeNull()
  })

  it('the new reasons are no stop kinds, so what the window may close is unchanged', () => {
    for (const reason of [CARD_RECUT, OWNER_KEPT_DECISION, OWNER_PATH])
      expect(Object.keys(STOP_KINDS)).not.toContain(reason)
  })
})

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
