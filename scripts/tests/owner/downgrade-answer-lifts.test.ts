import type { RequestOutcome, RequestTools } from '../../window/window-requests.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { downgradeAction, ownerAllowed } from '../../../src/commands/intake/admit.js'
import { downgradeQuestion, keptAsAsked, ownerKeptTheWitness } from '../../../src/commands/intake/downgrade-answer.js'
import { downgradeWaitId } from '../../core/downgrade-wait.js'
import { BOARD_ALARM, CARD_ADMITTED, CARD_STARTED, CARD_STOPPED, CARD_WAITING, OWNER_WAIT_CLOSED, OWNER_WAIT_OPENED, QUESTION_AGENT, WINDOW_REQUEST, WITNESS_DOWNGRADE } from '../../core/events.js'
import { ANSWER_SOURCE } from '../../core/inbox.js'
import { Rejection } from '../../core/stored-event.js'
import { runOwnerAnswer } from '../../owner/answer-process.js'
import { decisionOnAWait, sayToOwnerChannel, USED_WORD } from '../../owner/channel.js'
import { decisionsFileOf } from '../../policy/decisions/decisions.js'
import { BusDecisions } from '../../policy/decisions/index.js'
import { decisionsAdderOfBus, decisionsSettlerOfBus } from '../../policy/decisions/projection.js'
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
const ALLOW = '1'
const KEEP = '2'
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

function waitingOn(at: Room, witnesses: readonly string[], admitted: readonly string[], bodySha: string, questions: object): string[] {
  const actions = witnesses.map(witness => downgradeAction(CARD, witness, admitted))
  appendEvent(at.bench.db, { ts: at.bench.clock.now().toISOString(), type: CARD_WAITING, actor: 'worker:intake:s1', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_WAITING}:${WITNESS_DOWNGRADE}:${CARD}:${bodySha}`, payload: { reason: WITNESS_DOWNGRADE, witnesses, actions, bodySha, ...questions }, legacy: false })
  reduce(at.bench.db, 'pending', projectionsOnTheFake())
  const waiting = events(at.bench.db, { types: [CARD_WAITING], card: CARD }).find(event => event.data?.bodySha === bodySha)
  const asked = 'questions' in questions ? witnesses.length : 1
  const ids = Array.from({ length: asked }, (_, index) => downgradeWaitId(waiting!.id, index + 1, asked))
  expect(openWaits(at)).toEqual(expect.arrayContaining(ids))
  return ids
}

function downgradeWaits(at: Room, witnesses: readonly string[] = [WITNESS], admitted: readonly string[] = ADMITTED, bodySha = 'sha'): string[] {
  const questions = witnesses.map(old => downgradeQuestion(CARD, { id: `W${admitted.indexOf(old) + 1}`, old, weaker: 'a weaker one', unfit: false }))
  return waitingOn(at, witnesses, admitted, bodySha, { questions })
}

function waitWithoutAQuestion(at: Room, witnesses: readonly string[] = [WITNESS], admitted: readonly string[] = ADMITTED): string {
  return waitingOn(at, witnesses, admitted, 'old-sha', {})[0]!
}

function openWaits(at: Room): string[] {
  return cardBusOnTheFake(at.bench.db).openWaitsOfCard(CARD).map(open => open.id)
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

function requestsRun(at: Room): RequestOutcome[] {
  reduce(at.bench.db, 'pending', projectionsOnTheFake())
  const outcomes = new WindowRequests(at.bench.db, at.bench.clock.now, tools(at), WINDOW_REQUEST_BUS, at.channel, () => null, process.cwd(), at.bench.gitHub.client).run()
  reduce(at.bench.db, 'pending', projectionsOnTheFake())
  return outcomes
}

function said(at: Room, args: readonly string[]): { exit: number, lines: string } {
  const lines: string[] = []
  const exit = runOwnerAnswer(args, at.bench.db, at.channel, at.bench.clock.now(), line => lines.push(line), requestFromWindow.bind(null, WINDOW_REQUEST_BUS), ownerAnswerReads.bind(null, WINDOW_REQUEST_BUS))
  return { exit, lines: lines.join('\n') }
}

function answer(at: Room, target: string, ...words: string[]): RequestOutcome {
  expect(said(at, [target, ...words])).toMatchObject({ exit: 0 })
  const [outcome] = requestsRun(at)
  return outcome!
}

function stateOf(at: Room, wait: string): string {
  return (at.bench.db.prepare('SELECT state FROM owner_waits WHERE id = ?').get(wait) as { state: string }).state
}

function allowed(at: Room, witness = WITNESS, admitted: readonly string[] = ADMITTED): boolean {
  return ownerAllowed(new BusDecisions(at.bench.db), CARD, [witness], admitted)
}

function kept(at: Room, witness = WITNESS, admitted: readonly string[] = ADMITTED): boolean {
  return ownerKeptTheWitness(new BusDecisions(at.bench.db).inForce(), CARD, downgradeAction(CARD, witness, admitted))
}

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
  const [outcome] = requestsRun(at)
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
  it.each(['by its id', 'by its card'])('the allow option, named %s, closes the wait and records the allowance the next admit reads', (named) => {
    const at = room()
    const [wait] = downgradeWaits(at)
    expect(allowed(at)).toBe(false)

    const outcome = answer(at, named === 'by its id' ? wait! : `#${CARD}`, ALLOW, 'no, keep it')

    expect(outcome.kind, outcome.detail).toBe('done')
    expect(stateOf(at, wait!)).toBe('closed')
    expect([allowed(at), kept(at)]).toEqual([true, false])
    expect(decisionWords(at)).toEqual([expect.stringContaining(`${wait}: ${downgradeAction(CARD, WITNESS, ADMITTED)}`)])
  })

  it('the keep option closes the wait, allows nothing whatever the comment says, and stays in force as the answer', () => {
    const at = room()
    admittedCard(at)
    const [wait] = downgradeWaits(at, [WITNESS], BOTH_ADMITTED)

    const outcome = answer(at, wait!, KEEP, `yes, ${downgradeAction(CARD, WITNESS, BOTH_ADMITTED)}`)

    expect(outcome.kind, outcome.detail).toBe('done')
    expect(stateOf(at, wait!)).toBe('closed')
    expect([allowed(at, WITNESS, BOTH_ADMITTED), kept(at, WITNESS, BOTH_ADMITTED), kept(at, OTHER_WITNESS, BOTH_ADMITTED)]).toEqual([false, true, false])
    expect(decisionWords(at)).toEqual([expect.stringContaining(`${wait}: ${keptAsAsked(downgradeAction(CARD, WITNESS, BOTH_ADMITTED))}`)])
    expect(deadEnds(at)).toBe(0)
  })

  it.each(['да', 'yes', 'go ahead', 'нет', `take W1 of #${CARD}`, downgradeAction(CARD, WITNESS, ADMITTED)])('words in place of an option (%s) are refused with the options, and the wait stays open', (words) => {
    const at = room()
    const [wait] = downgradeWaits(at)

    expect(said(at, [wait!, words])).toEqual({ exit: 2, lines: expect.stringContaining('1. allow this weaker witness') })
    expect(said(at, [`#${CARD}`, words])).toEqual({ exit: 2, lines: expect.stringContaining(`${wait} is open on the card`) })
    expect(ownerCloses(at, wait!, words)).toMatchObject({ kind: 'refused' })

    expect(stateOf(at, wait!)).toBe('open')
    expect(decisionWords(at)).toEqual([])
  })

  it.each([['stop', 'owner.stop'], ['drop', 'owner.drop']])('the action %s with a reason, said of the card, asks for that move and leaves the wait unanswered', (move, kind) => {
    const at = room()
    const [wait] = downgradeWaits(at)

    expect(said(at, [`#${CARD}`, move, 'the card is cut'])).toMatchObject({ exit: 0 })

    expect(events(at.bench.db, { types: [WINDOW_REQUEST] }).map(({ data }) => data)).toEqual([expect.objectContaining({ kind, card: CARD, reason: 'the card is cut' })])
    expect(stateOf(at, wait!)).toBe('open')
  })

  it('words sent to the bus past the answer command do not close a wait that asks by options', () => {
    const at = room()
    const [wait] = downgradeWaits(at)
    const words = downgradeAction(CARD, WITNESS, ADMITTED)
    sayToOwnerChannel(at.channel, `answer #${CARD}: ${words}`, at.bench.clock.now())
    requestFromWindow(WINDOW_REQUEST_BUS, at.bench.db, at.bench.clock.now().toISOString(), 'test', { kind: 'owner.answer', card: CARD, text: words, from: ANSWER_SOURCE })

    expect(requestsRun(at)).toMatchObject([{ kind: 'refused', detail: expect.stringContaining('words move no card') }])

    expect([allowed(at), stateOf(at, wait!)]).toEqual([false, 'open'])
    expect(readdirSync(at.channel)).toEqual([expect.not.stringContaining(USED_WORD)])
  })

  it('a waiting that carries an empty action opens no wait', () => {
    const at = room()
    appendEvent(at.bench.db, { ts: at.bench.clock.now().toISOString(), type: CARD_WAITING, actor: 'worker:intake:s1', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_WAITING}:${WITNESS_DOWNGRADE}:${CARD}:empty`, payload: { reason: WITNESS_DOWNGRADE, witnesses: [WITNESS], actions: [downgradeAction(CARD, WITNESS, ADMITTED), ''], bodySha: 'empty' }, legacy: false })
    reduce(at.bench.db, 'pending', projectionsOnTheFake())

    expect(openWaits(at)).toEqual([])
    expect(allowed(at)).toBe(false)
  })

  it('the allowance comes from the waiting behind the open wait, not from an earlier waiting of the same card', () => {
    const at = room()
    closeWait(at, downgradeWaits(at, [WITNESS], BOTH_ADMITTED, 'first-body')[0]!)
    downgradeWaits(at, [OTHER_WITNESS], BOTH_ADMITTED, 'second-body')

    expect(answer(at, `#${CARD}`, ALLOW).kind).toBe('done')

    expect([allowed(at, OTHER_WITNESS, BOTH_ADMITTED), allowed(at, WITNESS, BOTH_ADMITTED)]).toEqual([true, false])
  })

  it('each of two witnesses asked at once is answered by the id of its own wait, and the card alone names neither', () => {
    const at = room()
    const [first, second] = downgradeWaits(at, BOTH_ADMITTED, BOTH_ADMITTED)

    const byTheCard = said(at, [`#${CARD}`, ALLOW])
    expect(byTheCard.exit).toBe(2)
    for (const wait of [first, second])
      expect(byTheCard.lines).toContain(`${wait} is open on the card`)
    expect(openWaits(at)).toEqual([first, second])

    expect(answer(at, second!, ALLOW).kind).toBe('done')
    expect(openWaits(at)).toEqual([first])
    expect([allowed(at, WITNESS, BOTH_ADMITTED), allowed(at, OTHER_WITNESS, BOTH_ADMITTED)]).toEqual([false, true])

    expect(answer(at, first!, KEEP).kind).toBe('done')
    expect(openWaits(at)).toEqual([])
    expect([allowed(at, WITNESS, BOTH_ADMITTED), kept(at, WITNESS, BOTH_ADMITTED)]).toEqual([false, true])
  })

  it('a number said of the card answers no owner wait that is not a downgrade wait', () => {
    const at = room()
    const wait = decisionWait(at)

    expect(said(at, [`#${CARD}`, ALLOW])).toEqual({ exit: 2, lines: expect.stringContaining(`${wait} is open on the card`) })

    expect(stateOf(at, wait)).toBe('open')
    expect(allowed(at)).toBe(false)
  })

  it.each([['allow', ALLOW], ['keep', KEEP]])('an answered downgrade wait (%s) releases the hold and queues the next node', (_, option) => {
    const at = room()
    parkedAnswer(at)
    const [wait] = downgradeWaits(at)
    at.bench.tick()
    expect(answerStates(at)).not.toContain('queued')

    expect(answer(at, wait!, option).kind).toBe('done')
    at.bench.tick()

    expect(stateOf(at, wait!)).toBe('closed')
    expect(answerStates(at)).toContain('queued')
    expect(deadEnds(at)).toBe(0)
  })

  it('an owner answer to another wait of a card with an open downgrade wait still raises the dead end and allows nothing', () => {
    const at = room()
    admittedCard(at)
    const [downgrade] = downgradeWaits(at)
    const wait = decisionWait(at)

    expect(answer(at, wait, '1', 'да').kind).toBe('done')

    expect(stateOf(at, downgrade!)).toBe('open')
    expect(deadEnds(at)).toBe(1)
    expect(decisionWords(at)).toEqual([])
    expect(allowed(at)).toBe(false)
  })
})

describe('an owner answer to a downgrade wait stored before the questions', () => {
  const COMMENTS = ['да', 'нет', 'launch it again', `take W1 of #${CARD}`, downgradeAction(CARD, WITNESS, ADMITTED)]

  it.each(COMMENTS)('words (%s) leave it open, and beside option 1 they close it and allow nothing', (words) => {
    const at = room()
    admittedCard(at)
    const wait = waitWithoutAQuestion(at)

    expect(said(at, [wait, words])).toEqual({ exit: 2, lines: expect.stringContaining('1. leave it to the window') })
    expect(ownerCloses(at, wait, words).kind).toBe('refused')
    expect(stateOf(at, wait)).toBe('open')

    const outcome = answer(at, wait, '1', words)

    expect(outcome.kind, outcome.detail).toBe('done')
    expect(stateOf(at, wait)).toBe('closed')
    expect(deadEnds(at)).toBe(1)
    expect([allowed(at), kept(at), decisionWords(at)]).toEqual([false, false, []])
  })

  it('one that asked two witnesses is one wait, and its answer allows neither', () => {
    const at = room()
    const wait = waitWithoutAQuestion(at, BOTH_ADMITTED, BOTH_ADMITTED)

    expect(openWaits(at)).toEqual([wait])
    expect(answer(at, `#${CARD}`, '1', 'yes').kind).toBe('done')

    expect([allowed(at, WITNESS, BOTH_ADMITTED), allowed(at, OTHER_WITNESS, BOTH_ADMITTED)]).toEqual([false, false])
  })
})
