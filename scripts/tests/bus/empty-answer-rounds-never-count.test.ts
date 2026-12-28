import type { Answerer } from '../../nodes/answer/answerer-contract.js'
import type { CardTreeTools } from '../../nodes/answer/card-tree.js'
import type { Lease } from './bus-fake.js'
import type { MergeBench } from './merge-bench.js'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { CARD_ADMITTED, CARD_ANSWERED, CARD_STARTED, CARD_STOPPED, DECISION_RECORDED, OWNER_WAIT_CLOSED, OWNER_WAIT_OPENED, POLICY_DENIED, QUESTION_AGENT, QUESTION_OWNER, REVIEW_ROUNDS_SPENT } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { EMPTY_ROUND_LIFTS } from '../../nodes/answer/duties/source.js'
import { cardDecisionCommand } from '../../policy/shards.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { AnswerExecutorOnTheFake as AnswerExecutor } from './answer-detection.js'
import { busOnFakeStore, FAILURES_TO_STOP, openBusWaitOnFakeStore, FAKE_REVIEW_ROUNDS as REVIEW_ROUNDS, windowRequestBusOnFakeStore } from './bus-fake.js'
import { sha } from './github-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, cardTransitionsOnTheFake, eventsOf, LAUNCH_BUS, mergeBench } from './merge-bench.js'

const { closeOwnerWait } = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS }).ownerWaits
const { appendEvent, leaseNext, queueTask } = busOnFakeStore(DatabaseSync, Rejection)
const openBusWait = openBusWaitOnFakeStore(Rejection)

const CARD = 2395
const SESSION = 'answer-session-empty'
const HEAD = sha('e')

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
  executor: AnswerExecutor
  decide: () => void
  lease: () => Lease | null
}

interface QuestionStop {
  head: string
  answerPushed: string | null
  reason?: typeof QUESTION_AGENT | typeof QUESTION_OWNER
}

const ANOTHER_HEAD = sha('a')

function cardWhoseAnswersLeaveNothing(question?: QuestionStop): Card {
  const made = mergeBench()
  benches.push(made)
  const trees = mkdtempSync(path.join(tmpdir(), 'bus-empty-answer-'))
  roots.push(trees)
  const worktree = path.join(trees, `mc-${CARD}`)
  mkdirSync(worktree)
  const ts = made.clock.now().toISOString()
  const text = `card: #${CARD} card-${CARD} [implement/construct/M/cheap/auto] · depends — · blocks —\nbranch: feat/card-${CARD}\ntouches: scripts/a.ts\ncontinue: stop\nwho: shift\n\nAnswer it.\n`
  appendEvent(made.db, { ts, type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:body:${CARD}`, payload: { card: `#${CARD}`, lane: 'lane-1', text, textSha: textSha(text) }, legacy: false })
  appendEvent(made.db, { ts, type: CARD_STARTED, actor: 'worker:launch:launch-1', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${CARD}`, payload: { session: 'card-session-1', worktree, branch: `feat/card-${CARD}`, base: sha('1') }, legacy: false })
  if (question !== undefined && question.answerPushed !== null)
    appendEvent(made.db, { ts, type: CARD_ANSWERED, actor: 'worker:answer:worker-1', cardId: CARD, pr: null, head: sha('d'), dedupeKey: `${CARD_ANSWERED}:${CARD}:fix`, payload: { session: SESSION, worktree, source: 'changes', from: sha('d'), to: question.answerPushed }, legacy: false })
  const stopHead = question?.head ?? null
  const stopDetail = question === undefined ? `a question on card #${CARD}` : `the fix is pushed on ${question.head}; nothing is left to answer on card #${CARD}`
  appendEvent(made.db, { ts, type: CARD_STOPPED, actor: 'worker:answer:worker-1', cardId: CARD, pr: null, head: stopHead, dedupeKey: `${CARD_STOPPED}:${CARD}`, payload: { reason: question?.reason ?? QUESTION_AGENT, detail: stopDetail }, legacy: false })
  made.tick()
  const stop = Number((made.db.prepare('SELECT max(id) AS id FROM events WHERE type = ?').get(CARD_STOPPED) as { id: number }).id)
  queueTask(made.db, ts, { queue: 'answer', cardId: CARD, stop, ...(question === undefined ? {} : { head: question.head }) })
  const cardTrees: CardTreeTools = { home: trees, exists: existsSync, branchOf: pr => `feat/card-${pr}`, recreate: () => {}, bringTo: () => {} }
  const answerer: Answerer = async () => ({ session: SESSION, resumed: true, before: HEAD, after: HEAD, owner: null })
  const executor = new AnswerExecutor({ cards: cardTransitionsOnTheFake(), silentMs: SILENT_MS, db: made.db, answerer, ownerMerges: () => '', clock: made.clock.now, trees: cardTrees, dirty: () => false, liveSession: () => null })
  let decided = 0
  const decide = (): void => {
    decided += 1
    appendEvent(made.db, { ts: made.clock.now().toISOString(), type: DECISION_RECORDED, actor: 'owner', cardId: null, pr: null, head: null, dedupeKey: `${DECISION_RECORDED}:${decided}`, payload: { source: 'owner', decision_id: 900 + decided, text: `#${CARD}: answer it again`, scope: [CARD] }, legacy: false })
    made.tick()
  }
  return { made, executor, decide, lease: () => leaseNext(made.db, pullRequests(made.db), made.clock.now().toISOString(), 'answer', 'worker:answer:worker-1') }
}

describe('empty answer rounds never count toward the review round limit', () => {
  it(`${REVIEW_ROUNDS} empty answers in a row on one head open no owner stop and no faulted-answer wait`, async () => {
    const card = cardWhoseAnswersLeaveNothing()

    const outcomes = []
    for (let round = 1; round <= REVIEW_ROUNDS; round++) {
      outcomes.push(await card.executor.answer(card.lease()!))
      card.decide()
    }

    const stopsAtTheFailureLimit = (round: number): string => round < FAILURES_TO_STOP ? 'queued' : 'stopped'
    expect(outcomes).toEqual(Array.from({ length: REVIEW_ROUNDS }, (_, index) => expect.objectContaining({ kind: 'denied', denial: expect.objectContaining({ reason: 'left_nothing' }) as unknown, next: stopsAtTheFailureLimit(index + 1) })))
    expect(outcomes.at(-1)).toMatchObject({ denial: { detail: expect.stringContaining(`empty answer ${REVIEW_ROUNDS} in a row, which the review round limit ${REVIEW_ROUNDS} does not count`) as unknown } })
    expect(eventsOf(card.made.db, CARD_STOPPED).map(each => each.reason)).not.toContain(QUESTION_OWNER)
    expect(eventsOf(card.made.db, OWNER_WAIT_OPENED)).toEqual([])
    expect(eventsOf(card.made.db, REVIEW_ROUNDS_SPENT)).toEqual([])
  })
})

async function anEmptyRoundThenTheNext(card: Card): Promise<unknown[]> {
  const empty = await card.executor.answer(card.lease()!)
  card.made.tick()
  const next = await card.executor.answer(card.lease()!)
  card.made.tick()
  return [empty, next]
}

const EMPTY_ROUND_THEN_WITHDRAWN = [
  expect.objectContaining({ kind: 'denied', denial: expect.objectContaining({ reason: 'left_nothing' }) as unknown, next: 'queued' }),
  expect.objectContaining({ kind: 'denied', denial: expect.objectContaining({ reason: 'nothing_to_answer' }) as unknown, next: 'withdrawn' }),
]

describe('a question.agent stop after an empty round', () => {
  it('a question stop on a head its own answer pushed opens no owner wait', async () => {
    const card = cardWhoseAnswersLeaveNothing({ head: HEAD, answerPushed: HEAD })

    expect(await anEmptyRoundThenTheNext(card)).toEqual(EMPTY_ROUND_THEN_WITHDRAWN)
    expect(eventsOf(card.made.db, OWNER_WAIT_OPENED)).toEqual([])
    expect(cardBusOnTheFake(card.made.db).openOwnerWaits().filter(wait => wait.card === CARD)).toEqual([])
  })

  it('a question stop on a head its own answer pushed closes the empty-round wait standing on it', async () => {
    const card = cardWhoseAnswersLeaveNothing({ head: HEAD, answerPushed: HEAD })
    const standing = anEmptyRoundWaitStanding(card)

    expect(await anEmptyRoundThenTheNext(card)).toEqual(EMPTY_ROUND_THEN_WITHDRAWN)
    expect(eventsOf(card.made.db, OWNER_WAIT_CLOSED)).toMatchObject([{ id: standing, answer: expect.stringContaining('the owner holds no question') as unknown }])
    expect(cardBusOnTheFake(card.made.db).openOwnerWaits().filter(wait => wait.card === CARD)).toEqual([])
  })

  it('a question stop on a head its own answer pushed closes no empty-round wait a second time', async () => {
    const card = cardWhoseAnswersLeaveNothing({ head: HEAD, answerPushed: HEAD })
    const alreadyClosed = anEmptyRoundWaitStanding(card)
    closeOwnerWait(card.made.db, card.made.clock.now().toISOString(), 'owner', alreadyClosed, 'closed by the owner', 1)
    card.made.tick()
    expect(cardBusOnTheFake(card.made.db).closedWaitIds()).toContain(alreadyClosed)

    expect(await anEmptyRoundThenTheNext(card)).toEqual(EMPTY_ROUND_THEN_WITHDRAWN)
    expect(eventsOf(card.made.db, OWNER_WAIT_CLOSED).filter(closed => closed.id === alreadyClosed)).toHaveLength(1)
  })

  it('a question stop on a head its own answer pushed leaves the card\'s other open owner wait open', async () => {
    const card = cardWhoseAnswersLeaveNothing({ head: HEAD, answerPushed: HEAD })
    const other = openBusWait(card.made.db, cardBusOnTheFake(card.made.db).closedWaitIds(), card.made.clock.now().toISOString(), 'worker:answer:worker-1', { need: 'decision', text: `card #${CARD}: which base does the fix go on?`, command: `construct answer #${CARD}`, card: CARD })
    card.made.tick()

    await anEmptyRoundThenTheNext(card)
    expect(eventsOf(card.made.db, OWNER_WAIT_CLOSED).filter(closed => closed.id === other)).toEqual([])
    expect(cardBusOnTheFake(card.made.db).openOwnerWaits().filter(wait => wait.card === CARD).map(wait => wait.id)).toContain(other)
  })

  it('a question stop on a head no answer pushed still waits for a decision', async () => {
    const card = cardWhoseAnswersLeaveNothing({ head: HEAD, answerPushed: null })

    expect(await anEmptyRoundThenTheNext(card)).toEqual(EMPTY_ROUND_THEN_WITHDRAWN)
    expect(eventsOf(card.made.db, OWNER_WAIT_OPENED)).toMatchObject([{ need: 'decision', card: CARD, text: expect.stringContaining(`card #${CARD} waits for the owner`) as unknown, lift: { on: [...EMPTY_ROUND_LIFTS], head: HEAD } }])
    expect(cardBusOnTheFake(card.made.db).openOwnerWaits().filter(wait => wait.card === CARD)).toHaveLength(1)
  })

  it('a question stop on a head other than the one its answer pushed still waits for a decision', async () => {
    const card = cardWhoseAnswersLeaveNothing({ head: HEAD, answerPushed: ANOTHER_HEAD })

    expect(await anEmptyRoundThenTheNext(card)).toEqual(EMPTY_ROUND_THEN_WITHDRAWN)
    expect(eventsOf(card.made.db, OWNER_WAIT_OPENED)).toMatchObject([{ need: 'decision', card: CARD, text: expect.stringContaining(`card #${CARD} waits for the owner`) as unknown, lift: { on: [...EMPTY_ROUND_LIFTS], head: HEAD } }])
    expect(cardBusOnTheFake(card.made.db).openOwnerWaits().filter(wait => wait.card === CARD)).toHaveLength(1)
  })
})

describe('a question.owner stop after an empty round', () => {
  it('a question.owner stop on a head its own answer pushed still waits for a decision', async () => {
    const card = cardWhoseAnswersLeaveNothing({ head: HEAD, answerPushed: HEAD, reason: QUESTION_OWNER })
    appendEvent(card.made.db, { ts: card.made.clock.now().toISOString(), type: POLICY_DENIED, actor: 'policy', cardId: CARD, pr: null, head: HEAD, dedupeKey: `${POLICY_DENIED}:${CARD}:empty-round`, payload: { command: 'answer', kind: 'technical', reason: 'left_nothing', detail: `the answer round on card #${CARD} left nothing` }, legacy: false })
    card.made.tick()

    expect(await card.executor.answer(card.lease()!)).toMatchObject({ kind: 'denied', next: 'withdrawn' })
    card.made.tick()
    expect(eventsOf(card.made.db, OWNER_WAIT_OPENED)).toMatchObject([{ need: 'decision', card: CARD, text: expect.stringContaining(`${QUESTION_OWNER} stop left nothing`) as unknown }])
    expect(cardBusOnTheFake(card.made.db).openOwnerWaits().filter(wait => wait.card === CARD)).toHaveLength(1)
  })
})

function anEmptyRoundWaitStanding(card: Card): string {
  const text = `card #${CARD} waits for the owner: an answer round after its ${QUESTION_AGENT} stop left nothing, so no answer round runs until a decision bound to the card, an amend or a new head`
  const standing = openBusWait(card.made.db, cardBusOnTheFake(card.made.db).closedWaitIds(), card.made.clock.now().toISOString(), 'worker:answer:worker-1', { need: 'decision', text, command: cardDecisionCommand(CARD), card: CARD, lift: { on: [...EMPTY_ROUND_LIFTS], head: HEAD } })
  card.made.tick()
  return standing
}
