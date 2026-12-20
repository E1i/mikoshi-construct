import type { RequestOutcome, RequestTools } from '../../window/window-requests.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { downgradeAction, ownerAllowed } from '../../../src/commands/intake/admit.js'
import { ownerAnsweredTheDowngrade } from '../../../src/commands/intake/downgrade-answer.js'
import { BOARD_ALARM, CARD_ADMITTED, CARD_STARTED, CARD_STOPPED, CARD_WAITING, OWNER_WAIT_CLOSED, OWNER_WAIT_OPENED, QUESTION_AGENT, WITNESS_DOWNGRADE } from '../../core/events.js'
import { ANSWER_SOURCE } from '../../core/inbox.js'
import { Rejection } from '../../core/stored-event.js'
import { runOwnerAnswer } from '../../owner/answer-process.js'
import { decisionOnAWait, sayToOwnerChannel } from '../../owner/channel.js'
import { decisionsFileOf } from '../../policy/decisions/decisions.js'
import { BusDecisions } from '../../policy/decisions/index.js'
import { decisionsAdderOfBus, decisionsSettlerOfBus } from '../../policy/decisions/projection.js'
import { downgradeWaitId } from '../../supervisor/card-waits.js'
import { ownerAnswerReads, requestFromWindow, runRequest, WindowRequests } from '../../window/window-requests.js'
import { busOnFakeStore, decisionEventReadsOnFakeStore, windowRequestBusOnFakeStore } from '../bus/bus-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, LAUNCH_BUS, liveBench, projectionsOnTheFake } from '../bus/merge-bench.js'

const DECISION_EVENT_READS = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const { events } = BUS_CONTRACT
const { appendEvent, queueTask, reduce } = busOnFakeStore(DatabaseSync, Rejection)

interface Room {
  bench: MergeBench
  channel: string
}

const CARD = 2468
const WITNESS = 'the owner allows lowering this witness'
const OTHER_WITNESS = 'a second witness the card was admitted with'
const ADMITTED = [WITNESS]
const BOTH_ADMITTED = [WITNESS, OTHER_WITNESS]
const rooms: { bench: MergeBench, root: string }[] = []

afterEach(() => {
  for (const { bench, root } of rooms.splice(0)) {
    bench.close()
    rmSync(root, { recursive: true, force: true })
  }
})

function room(): Room {
  const bench = liveBench()
  const root = mkdtempSync(path.join(tmpdir(), 'downgrade-answer-'))
  rooms.push({ bench, root })
  writeFileSync(decisionsFileOf(bench.busPath), '')
  return { bench, channel: path.join(root, 'owner-answers') }
}

function downgradeWait(at: Room, witnesses: readonly string[] = [WITNESS], admitted: readonly string[] = ADMITTED, bodySha = 'sha'): string {
  const actions = witnesses.map(witness => downgradeAction(CARD, witness, admitted))
  appendEvent(at.bench.db, { ts: at.bench.clock.now().toISOString(), type: CARD_WAITING, actor: 'worker:intake:s1', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_WAITING}:${WITNESS_DOWNGRADE}:${CARD}:${bodySha}`, payload: { reason: WITNESS_DOWNGRADE, witnesses, actions, bodySha }, legacy: false })
  reduce(at.bench.db, 'pending', projectionsOnTheFake())
  const waiting = events(at.bench.db, { types: [CARD_WAITING], card: CARD }).find(event => event.data?.bodySha === bodySha)
  const id = downgradeWaitId(waiting!.id)
  expect(cardBusOnTheFake(at.bench.db).openWaitsOfCard(CARD).map(open => open.id)).toContain(id)
  return id
}

function decisionWait(at: Room): string {
  appendEvent(at.bench.db, { ts: at.bench.clock.now().toISOString(), type: OWNER_WAIT_OPENED, actor: 'worker:answer:s1', cardId: CARD, pr: null, head: null, dedupeKey: `${OWNER_WAIT_OPENED}:Q1`, payload: { id: 'Q1', need: 'decision', text: 'take the card on?', card: CARD, request: 1 }, legacy: false })
  reduce(at.bench.db, 'pending', projectionsOnTheFake())
  expect(stateOf(at, 'Q1')).toBe('open')
  return 'Q1'
}

function closeWait(at: Room, wait: string): void {
  appendEvent(at.bench.db, { ts: at.bench.clock.now().toISOString(), type: OWNER_WAIT_CLOSED, actor: 'worker:intake:s1', cardId: CARD, pr: null, head: null, dedupeKey: `${OWNER_WAIT_CLOSED}:${wait}`, payload: { id: wait, answer: 'the card was admitted again with a new body' }, legacy: false })
  reduce(at.bench.db, 'pending', projectionsOnTheFake())
  expect(stateOf(at, wait)).toBe('closed')
}

function refuse(): never {
  throw new Error('an answer uses no other tool')
}

function tools(at: Room): RequestTools {
  return { treeOf: refuse, exists: refuse, cutTree: refuse, dryRunOf: refuse, addDecision: decisionsAdderOfBus(at.bench.db, at.bench.busPath, at.bench.clock.now, DECISION_EVENT_READS), settleDecisions: decisionsSettlerOfBus(at.bench.db, at.bench.busPath, at.bench.clock.now, projectionsOnTheFake(), DECISION_EVENT_READS), causeHolds: refuse, closePr: refuse, closeDropped: () => [] }
}

function answer(at: Room, words: string): RequestOutcome {
  expect(runOwnerAnswer([`#${CARD}`, words], at.bench.db, at.channel, at.bench.clock.now(), () => {}, requestFromWindow.bind(null, WINDOW_REQUEST_BUS), ownerAnswerReads.bind(null, WINDOW_REQUEST_BUS))).toBe(0)
  reduce(at.bench.db, 'pending', projectionsOnTheFake())
  const [outcome] = new WindowRequests(at.bench.db, at.bench.clock.now, tools(at), WINDOW_REQUEST_BUS, at.channel, () => null, process.cwd(), at.bench.gitHub.client).run()
  reduce(at.bench.db, 'pending', projectionsOnTheFake())
  return outcome!
}

function stateOf(at: Room, wait: string): string {
  return (at.bench.db.prepare('SELECT state FROM owner_waits WHERE id = ?').get(wait) as { state: string }).state
}

function allowed(at: Room, witnesses: readonly string[] = [WITNESS], admitted: readonly string[] = ADMITTED): boolean {
  return ownerAllowed(new BusDecisions(at.bench.db), CARD, witnesses, admitted)
}

const OWNER_PROSE = 'accept the two real launch-node tests in launch-node.test.ts as W1 for #2468; the end-to-end proof becomes its own card on the bus fake'

function parkedAnswer(at: Room): void {
  const ts = at.bench.clock.now().toISOString()
  appendEvent(at.bench.db, { ts, type: CARD_STARTED, actor: 'worker:launch:launch-1', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${CARD}`, payload: { session: 'card-session-1', worktree: '/nowhere', branch: `feat/card-${CARD}`, base: 'a'.repeat(40) }, legacy: false })
  appendEvent(at.bench.db, { ts, type: CARD_STOPPED, actor: 'worker:launch:launch-1', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:${CARD}`, payload: { reason: QUESTION_AGENT, detail: `a question on card #${CARD}` }, legacy: false })
  at.bench.tick()
  const stop = Number((at.bench.db.prepare('SELECT max(id) AS id FROM events WHERE type = ?').get(CARD_STOPPED) as { id: number }).id)
  queueTask(at.bench.db, ts, { queue: 'answer', cardId: CARD, stop })
}

function answerStates(at: Room): string[] {
  return (at.bench.db.prepare(`SELECT state FROM tasks WHERE queue = 'answer' AND card_id = ?`).all(CARD) as { state: string }[]).map(task => task.state)
}

function ownerCloses(at: Room, wait: string, words: string): RequestOutcome {
  sayToOwnerChannel(at.channel, decisionOnAWait(wait, words), at.bench.clock.now())
  expect(runRequest(WINDOW_REQUEST_BUS, ['owner.wait.close', '--id', wait, '--from', ANSWER_SOURCE], at.bench.db, at.bench.clock.now(), 'test', () => {})).toBe(0)
  const [outcome] = new WindowRequests(at.bench.db, at.bench.clock.now, tools(at), WINDOW_REQUEST_BUS, at.channel, () => null, process.cwd(), at.bench.gitHub.client).run()
  reduce(at.bench.db, 'pending', projectionsOnTheFake())
  return outcome!
}

function admittedCard(at: Room): void {
  const text = `card: #${CARD} card-${CARD} [implement/netwatch/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-${CARD}\ntouches: scripts/a.ts\ncontinue: stop\nwho: shift\n\nAnswer it.\n`
  appendEvent(at.bench.db, { ts: at.bench.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:body:${CARD}`, payload: { card: `#${CARD}`, lane: 'lane-1', text, textSha: textSha(text) }, legacy: false })
  reduce(at.bench.db, 'pending', projectionsOnTheFake())
}

function deadEnds(at: Room): number {
  return events(at.bench.db, { types: [BOARD_ALARM], card: CARD }).filter(alarm => alarm.data?.reason === 'dead_end').length
}

function decisionWords(at: Room): string[] {
  return new BusDecisions(at.bench.db).inForce().filter(decision => decision.cards.includes(CARD)).map(decision => decision.words)
}

describe('an owner answer to a witness-downgrade wait', () => {
  it('an owner yes in free words on a downgrade wait lets the same admit through', () => {
    const at = room()
    const wait = downgradeWait(at)
    expect(stateOf(at, wait)).toBe('open')
    expect(allowed(at)).toBe(false)

    const outcome = answer(at, 'да, можно')

    expect(outcome, outcome.detail).toMatchObject({ kind: 'done' })
    expect(stateOf(at, wait)).toBe('closed')
    expect(allowed(at)).toBe(true)
    expect(decisionWords(at)).toEqual([expect.stringContaining('да, можно')])
    expect(decisionWords(at)[0]).toContain(downgradeAction(CARD, WITNESS, ADMITTED))
  })

  it.each(['Да', 'Yes', 'OK', 'Можно', 'да!', 'ok.', 'можно)', 'Да, можно!', 'go ahead', 'go  ahead', 'Go ahead.'])('a plain yes as typed (%s) lifts the downgrade', (words) => {
    const at = room()
    const wait = downgradeWait(at)

    expect(answer(at, words).kind).toBe('done')

    expect(stateOf(at, wait)).toBe('closed')
    expect(allowed(at)).toBe(true)
    expect(decisionWords(at)).toEqual([`${wait}: ${downgradeAction(CARD, WITNESS, ADMITTED)} — the owner's words: ${words}`])
  })

  it('a waiting that carries an empty action opens no wait, so no answer can join it into an allowance', () => {
    const at = room()
    appendEvent(at.bench.db, { ts: at.bench.clock.now().toISOString(), type: CARD_WAITING, actor: 'worker:intake:s1', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_WAITING}:${WITNESS_DOWNGRADE}:${CARD}:empty`, payload: { reason: WITNESS_DOWNGRADE, witnesses: [WITNESS], actions: [downgradeAction(CARD, WITNESS, ADMITTED), ''], bodySha: 'empty' }, legacy: false })
    reduce(at.bench.db, 'pending', projectionsOnTheFake())

    expect(cardBusOnTheFake(at.bench.db).openWaitsOfCard(CARD)).toEqual([])
    expect(allowed(at)).toBe(false)
  })

  it.each(['нет', 'no, keep the witness', 'не разрешаю', 'нельзя', 'keep the witness', 'не нужно', 'не стоит', 'оставь свидетель', 'don\'t', 'подожди', 'да, но не сейчас', 'yes, but wait for #2494', 'да, оставим свидетель', 'ок, оставить как есть', 'ok, leave the witness as it is', 'ok, skip it', 'давай отменим', 'хорошо, отложим', 'yes — don’t lower it', 'ok, I won’t allow it', 'да, но', 'обсудим', 'спроси ревьюера', 'обсудим, да'])('an answer that is not a plain yes (%s) closes the wait and lifts nothing', (words) => {
    const at = room()
    const wait = downgradeWait(at)

    expect(answer(at, words).kind).toBe('done')

    expect(stateOf(at, wait)).toBe('closed')
    expect(allowed(at)).toBe(false)
    expect(decisionWords(at)).toEqual([`${wait}: ${words}`])
  })

  it('an owner answer that already carries the allowance is recorded as said', () => {
    const at = room()
    const wait = downgradeWait(at)
    const said = downgradeAction(CARD, WITNESS, ADMITTED)

    expect(answer(at, said).kind).toBe('done')

    expect(allowed(at)).toBe(true)
    expect(decisionWords(at)).toEqual([`${wait}: ${said}`])
  })

  it('the allowance comes from the waiting behind the open wait, not from an earlier waiting of the same card', () => {
    const at = room()
    closeWait(at, downgradeWait(at, [WITNESS], BOTH_ADMITTED, 'first-body'))
    downgradeWait(at, [OTHER_WITNESS], BOTH_ADMITTED, 'second-body')

    expect(answer(at, 'да').kind).toBe('done')

    expect(allowed(at, [OTHER_WITNESS], BOTH_ADMITTED)).toBe(true)
    expect(allowed(at, [WITNESS], BOTH_ADMITTED)).toBe(false)
  })

  it('an answer to the second of two open downgrade waits of the card reads the witness that wait asked', () => {
    const at = room()
    const first = downgradeWait(at, [WITNESS], BOTH_ADMITTED, 'first-body')
    const second = downgradeWait(at, [OTHER_WITNESS], BOTH_ADMITTED, 'second-body')
    expect(cardBusOnTheFake(at.bench.db).openWaitsOfCard(CARD).map(open => open.id)).toEqual(expect.arrayContaining([first, second]))

    const outcome = ownerCloses(at, second, 'да')

    expect(outcome.kind).toBe('done')
    expect(outcome.detail).toContain(`read as allowing ${downgradeAction(CARD, OTHER_WITNESS, BOTH_ADMITTED)}`)
    expect(stateOf(at, first)).toBe('open')
    expect(allowed(at, [OTHER_WITNESS], BOTH_ADMITTED)).toBe(true)
    expect(allowed(at, [WITNESS], BOTH_ADMITTED)).toBe(false)
  })

  it('a yes to an owner wait of the card that is not a downgrade wait is recorded as said', () => {
    const at = room()
    const wait = decisionWait(at)

    expect(answer(at, 'да').kind).toBe('done')

    expect(stateOf(at, wait)).toBe('closed')
    expect(decisionWords(at)).toEqual([`${wait}: да`])
    expect(allowed(at)).toBe(false)
  })

  it('an answer that keeps one of two asked witnesses in its own words lifts neither', () => {
    const at = room()
    const wait = downgradeWait(at, BOTH_ADMITTED, BOTH_ADMITTED)

    expect(answer(at, 'да, только W1').kind).toBe('done')

    expect(decisionWords(at)).toEqual([`${wait}: да, только W1`])
    expect(allowed(at, [WITNESS], BOTH_ADMITTED)).toBe(false)
    expect(allowed(at, [OTHER_WITNESS], BOTH_ADMITTED)).toBe(false)
  })

  it('a plain yes to a wait that asks for two witnesses lifts both', () => {
    const at = room()
    downgradeWait(at, BOTH_ADMITTED, BOTH_ADMITTED)

    expect(answer(at, 'yes').kind).toBe('done')

    expect(allowed(at, [WITNESS], BOTH_ADMITTED)).toBe(true)
    expect(allowed(at, [OTHER_WITNESS], BOTH_ADMITTED)).toBe(true)
  })

  it('an answered downgrade wait releases the hold, queues the next node and never reopens under a new id', () => {
    const at = room()
    parkedAnswer(at)
    const wait = downgradeWait(at)
    at.bench.tick()
    expect(answerStates(at)).not.toContain('queued')

    expect(ownerCloses(at, wait, OWNER_PROSE).kind).toBe('done')
    at.bench.tick()

    expect(stateOf(at, wait)).toBe('closed')
    expect(allowed(at)).toBe(true)
    expect(answerStates(at)).toContain('queued')
    expect(deadEnds(at)).toBe(0)
    expect(decisionWords(at)).toEqual([`${wait}: ${downgradeAction(CARD, WITNESS, ADMITTED)} — the owner's words: ${OWNER_PROSE}`])
  })

  it('a no on a downgrade wait stays in force as the answer, so intake asks the same downgrade no second time', () => {
    const at = room()
    admittedCard(at)
    const wait = downgradeWait(at)

    expect(ownerCloses(at, wait, 'never').kind).toBe('done')

    expect(stateOf(at, wait)).toBe('closed')
    expect(allowed(at)).toBe(false)
    expect(deadEnds(at)).toBe(0)
    expect(ownerAnsweredTheDowngrade(new BusDecisions(at.bench.db).inForce(), CARD, [downgradeAction(CARD, WITNESS, ADMITTED)])).toBe(true)
    expect(ownerAnsweredTheDowngrade(new BusDecisions(at.bench.db).inForce(), CARD, [downgradeAction(CARD, WITNESS, BOTH_ADMITTED), downgradeAction(CARD, OTHER_WITNESS, BOTH_ADMITTED)])).toBe(false)
  })

  it.each(['reject', 'отказ', 'против', 'нет', 'yes, but wait for #2494', 'да, только W1', 'keep it', 'ок, W1 остаётся', 'accept nothing', 'Fine, W1 is the launch-node test now.', 'W1 = the two launch-node tests; e2e is its own card'])('an answer on the downgrade wait that does not consent (%s) allows nothing, is kept as the answer and says how it was read', (words) => {
    const at = room()
    const wait = downgradeWait(at)

    const outcome = ownerCloses(at, wait, words)
    expect(outcome.kind).toBe('done')
    expect(outcome.detail).toContain(`read as not allowing ${downgradeAction(CARD, WITNESS, ADMITTED)}`)

    expect(allowed(at)).toBe(false)
    expect(ownerAnsweredTheDowngrade(new BusDecisions(at.bench.db).inForce(), CARD, [downgradeAction(CARD, WITNESS, ADMITTED)])).toBe(true)
  })

  it.each(['Да, можно', 'go ahead', `W1 of #${CARD} is the launch-node test now`])('a plain consent, or words naming the card and the witness (%s), allow it and say so', (words) => {
    const at = room()
    const wait = downgradeWait(at)

    const outcome = ownerCloses(at, wait, words)
    expect(outcome.kind).toBe('done')
    expect(outcome.detail).toContain(`read as allowing ${downgradeAction(CARD, WITNESS, ADMITTED)}`)

    expect(allowed(at)).toBe(true)
  })

  it.each(['continue with the launch-node test as W1', 'answer: keep W1', 'launch it again'])('an answer on the downgrade wait that starts with a node word (%s) is still the downgrade answer: recorded, no other node queued', (words) => {
    const at = room()
    admittedCard(at)
    const wait = downgradeWait(at)

    const outcome = ownerCloses(at, wait, words)

    expect(outcome.kind).toBe('done')
    expect(outcome.detail).not.toContain('names no PR')
    expect(outcome.detail).not.toContain('launch task')
    expect((at.bench.db.prepare(`SELECT count(*) AS n FROM tasks WHERE queue = 'launch' AND card_id = ?`).get(CARD) as { n: number }).n).toBe(0)
    expect(ownerAnsweredTheDowngrade(new BusDecisions(at.bench.db).inForce(), CARD, [downgradeAction(CARD, WITNESS, ADMITTED)])).toBe(true)
    expect(allowed(at)).toBe(false)
  })

  it('an owner answer to another wait of a card with an open downgrade wait still raises the dead end and allows nothing', () => {
    const at = room()
    admittedCard(at)
    const downgrade = downgradeWait(at)
    const wait = decisionWait(at)

    const outcome = ownerCloses(at, wait, 'да')

    expect(outcome.kind).toBe('done')
    expect(outcome.detail).not.toContain('witness downgrade')
    expect(stateOf(at, downgrade)).toBe('open')
    expect(deadEnds(at)).toBe(1)
    expect(decisionWords(at)).toEqual([`${wait}: да`])
    expect(allowed(at)).toBe(false)
  })

  it('an answer that names one of the two asked allowances lifts only the one it names', () => {
    const at = room()
    const wait = downgradeWait(at, BOTH_ADMITTED, BOTH_ADMITTED)
    const said = `да, ${downgradeAction(CARD, WITNESS, BOTH_ADMITTED)}`

    expect(answer(at, said).kind).toBe('done')

    expect(decisionWords(at)).toEqual([`${wait}: ${said}`])
    expect(allowed(at, [WITNESS], BOTH_ADMITTED)).toBe(true)
    expect(allowed(at, [OTHER_WITNESS], BOTH_ADMITTED)).toBe(false)
  })
})
