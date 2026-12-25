import type { RequestOutcome, RequestTools } from '../../window/window-requests.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { CARD_HELD, CARD_RELEASED, WINDOW_REQUEST } from '../../core/events.js'
import { OWNER } from '../../core/inbox.js'
import { all as pullRequests } from '../../core/pr-readings.js'
import { Rejection } from '../../core/stored-event.js'
import { roundLimitQuestion } from '../../nodes/review/round-limit-question.js'
import { answerWord, runOwnerAnswer } from '../../owner/answer-process.js'
import { sayToOwnerChannel } from '../../owner/channel.js'
import { decisionsFileOf } from '../../policy/decisions/decisions.js'
import { decisionsAdderOfBus, decisionsSettlerOfBus } from '../../policy/decisions/projection.js'
import { closedByRounds } from '../../policy/round-limit-decision.js'
import { decisionsInForceAt } from '../../policy/shards.js'
import { ownerAnswerReads, requestFromWindow, WindowRequests } from '../../window/window-requests.js'
import { busOnFakeStore, decisionEventReadsOnFakeStore, openOwnerWaitOnFakeStore, roundReadsOnFakeStore, windowRequestBusOnFakeStore } from '../bus/bus-fake.js'
import { sha } from '../bus/github-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, eventCount, eventsOf, LAUNCH_BUS, liveBench, projectionsOnTheFake, spendReviewRounds } from '../bus/merge-bench.js'

const DECISION_EVENT_READS = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)
const RULE_READS = roundReadsOnFakeStore(Rejection)
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const openOwnerWait = openOwnerWaitOnFakeStore(Rejection)
const { appendEvent, leaseNext, queueTask, reduce } = busOnFakeStore(DatabaseSync, Rejection)

interface Room {
  bench: MergeBench
  channel: string
  lines: string[]
}

interface Fixture {
  card: number
  pr: number
  need: 'decision' | 'command'
  waits: number
}

const FIXTURES: Readonly<Record<string, Fixture>> = {
  'Q321/Q322': { card: 1847, pr: 1578, need: 'decision', waits: 2 },
  'Q332': { card: 1843, pr: 1590, need: 'decision', waits: 1 },
  'Q335': { card: 1870, pr: 1594, need: 'command', waits: 1 },
  'Q336': { card: 1864, pr: 1586, need: 'decision', waits: 1 },
}

const HEAD = sha('a')
const OWNER_MARK = /^\[owner\] /
const rooms: { bench: MergeBench, root: string }[] = []

afterEach(() => {
  for (const { bench, root } of rooms.splice(0)) {
    bench.close()
    rmSync(root, { recursive: true, force: true })
  }
})

function cardLine(card: number): string {
  return `#${card} a-card [implement/netwatch/M/cheap/auto] · depends — · blocks —`
}

function roomWithPr(card: number, pr: number): Room {
  const bench = liveBench()
  const root = mkdtempSync(path.join(tmpdir(), 'construct-answer-'))
  rooms.push({ bench, root })
  writeFileSync(decisionsFileOf(bench.busPath), '')
  bench.gitHub.open({ number: pr, head: HEAD, body: cardLine(card) })
  bench.tick()
  return { bench, channel: path.join(root, 'owner-answers'), lines: [] }
}

function waitOn(room: Room, card: number, pr: number, need: Fixture['need'], reason = 0): string {
  const wait = openOwnerWait(room.bench.db, room.bench.clock.now().toISOString(), 'policy', { need, text: `card #${card} waits for the owner on reason ${reason}`, card, pr, ...(need === 'command' ? { command: `pnpm bus:request amend --card ${card}` } : {}), lift: { on: ['owner-answer'] } })
  reduce(room.bench.db, 'pending', projectionsOnTheFake())
  return wait
}

function refuse(): never {
  throw new Error('an answer uses no other tool')
}

function tools(room: Room): RequestTools {
  return { treeOf: refuse, exists: refuse, cutTree: refuse, dryRunOf: refuse, addDecision: decisionsAdderOfBus(room.bench.db, room.bench.busPath, room.bench.clock.now, DECISION_EVENT_READS), settleDecisions: decisionsSettlerOfBus(room.bench.db, room.bench.busPath, room.bench.clock.now, projectionsOnTheFake(), DECISION_EVENT_READS), causeHolds: refuse, closePr: refuse, closeDropped: () => [] }
}

function busRun(room: Room): RequestOutcome[] {
  reduce(room.bench.db, 'pending', projectionsOnTheFake())
  const outcomes = new WindowRequests(room.bench.db, room.bench.clock.now, tools(room), WINDOW_REQUEST_BUS, room.channel, () => null, process.cwd(), room.bench.gitHub.client).run()
  reduce(room.bench.db, 'pending', projectionsOnTheFake())
  return outcomes
}

function answer(room: Room, named: string, words: string): RequestOutcome {
  expect(runOwnerAnswer([named, words], room.bench.db, room.channel, room.bench.clock.now(), line => room.lines.push(line), requestFromWindow.bind(null, WINDOW_REQUEST_BUS), ownerAnswerReads.bind(null, WINDOW_REQUEST_BUS))).toBe(0)
  const [outcome] = busRun(room)
  return outcome!
}

function stateOf(room: Room, wait: string): string {
  return (room.bench.db.prepare('SELECT state FROM owner_waits WHERE id = ?').get(wait) as { state: string }).state
}

function decisionsOn(room: Room, card: number): string[] {
  return decisionsInForceAt(room.bench.db, room.bench.clock.now()).filter(decision => decision.cards.includes(card)).map(decision => decision.text.replace(OWNER_MARK, ''))
}

describe('owner:answer <Q|#card> "words"', () => {
  it.each(Object.entries(FIXTURES))('the waits of 2026-11-12 close through one command: %s', (_name, fixture) => {
    const room = roomWithPr(fixture.card, fixture.pr)
    const waits = Array.from({ length: fixture.waits }, (_, reason) => waitOn(room, fixture.card, fixture.pr, fixture.need, reason))

    if (waits.length > 1) {
      const many = answer(room, `#${fixture.card}`, 'the second path')
      expect(many).toMatchObject({ kind: 'refused', detail: expect.stringContaining(`${waits.length} open waits (${waits.join(', ')})`) })
      expect(waits.map(wait => stateOf(room, wait))).toEqual(waits.map(() => 'open'))
      expect(answer(room, waits[0]!, 'the first path').kind).toBe('done')
    }

    const last = answer(room, `#${fixture.card}`, 'the second path')
    expect(last, last.detail).toMatchObject({ kind: 'done', detail: expect.stringContaining(`closed ${waits.at(-1)!}: the second path`) })
    for (const wait of waits)
      expect(stateOf(room, wait)).toBe('closed')
    expect(decisionsOn(room, fixture.card)).toEqual(waits.map((wait, at) => `${wait}: the ${at === waits.length - 1 ? 'second' : 'first'} path`))

    expect(answer(room, waits.at(-1)!, 'once more')).toMatchObject({ kind: 'refused', detail: `${waits.at(-1)!} is no open owner wait; nothing moves` })
  })

  it('an answer past the round limit queues a review on the current head', () => {
    const [card, pr] = [1743, 1588]
    const room = roomWithPr(card, pr)
    spendReviewRounds(room.bench, pr, HEAD)
    const question = roundLimitQuestion({ cardId: card, pr, head: HEAD, line: 'past the limit', blocking: ['a finding'], repeats: false, offersACut: false })
    const wait = openOwnerWait(room.bench.db, room.bench.clock.now().toISOString(), 'policy', { need: 'decision', question, card, pr, lift: { on: ['owner-answer'] } })
    reduce(room.bench.db, 'pending', projectionsOnTheFake())
    const now = (): string => room.bench.clock.now().toISOString()
    expect(closedByRounds(room.bench.db, RULE_READS, now(), 'answer', pr, HEAD)).toBe(true)

    const outcome = answer(room, wait, '2')

    expect(outcome, outcome.detail).toMatchObject({ kind: 'done', detail: expect.stringContaining(`closed ${wait}: option 2`) })
    expect(stateOf(room, wait)).toBe('closed')
    expect(decisionsOn(room, card)).toEqual([expect.stringContaining(`continue-fixes PR #${pr} at ${HEAD}: ${wait}: option 2`)])
    expect(closedByRounds(room.bench.db, RULE_READS, now(), 'answer', pr, HEAD)).toBe(false)

    const fixed = sha('e')
    room.bench.gitHub.open({ number: pr, head: fixed, body: cardLine(card) })
    room.bench.tick()
    expect(closedByRounds(room.bench.db, RULE_READS, now(), 'review', pr, fixed)).toBe(false)
  })

  it('owner:answer by card with a leased answer task binds the word as a decision', () => {
    const [card, pr] = [1950, 1586]
    const room = roomWithPr(card, pr)
    const ts = room.bench.clock.now().toISOString()
    queueTask(room.bench.db, ts, { queue: 'answer', cardId: card, pr, head: HEAD })
    expect(leaseNext(room.bench.db, pullRequests(room.bench.db), ts, 'answer', 'worker:answer:worker-1')).not.toBeNull()

    const outcome = answer(room, `#${card}`, 'keep the stop word in the CLI')

    expect(outcome, outcome.detail).toMatchObject({ kind: 'done', detail: expect.stringContaining(`bound to card #${card} as a decision`) })
    expect(decisionsOn(room, card)).toEqual(['keep the stop word in the CLI'])
    expect(readdirSync(room.channel).filter(file => file.endsWith('.md'))).toHaveLength(0)
    expect(answer(room, `#${card}`, 'keep the stop word in the CLI')).toMatchObject({ kind: 'done', detail: expect.stringContaining('already') })
    expect(decisionsOn(room, card)).toEqual(['keep the stop word in the CLI'])
  })

  it('owner:answer by card with an open wait closes it and binds the decision', () => {
    const [card, pr] = [1870, 1594]
    const room = roomWithPr(card, pr)
    const wait = openOwnerWait(room.bench.db, room.bench.clock.now().toISOString(), 'policy', { need: 'decision', text: `PR #${pr} of card #${card} waits for the owner's word`, card, pr })
    reduce(room.bench.db, 'pending', projectionsOnTheFake())

    const outcome = answer(room, `#${card}`, 'merged by hand')

    expect(outcome, outcome.detail).toMatchObject({ kind: 'done', detail: expect.stringContaining(`closed ${wait}: merged by hand; bound to card #${card} as a decision`) })
    expect(stateOf(room, wait)).toBe('closed')
    expect(decisionsOn(room, card)).toEqual([`${wait}: merged by hand`])
  })

  it('owner:answer by card on a held card binds the decision and keeps the hold', () => {
    const [card, pr] = [1916, 1586]
    const room = roomWithPr(card, pr)
    appendEvent(room.bench.db, { ts: room.bench.clock.now().toISOString(), type: CARD_HELD, actor: OWNER, cardId: card, pr: null, head: null, dedupeKey: `${CARD_HELD}:${card}`, payload: { request: 1, reason: 'held' }, legacy: false })
    reduce(room.bench.db, 'pending', projectionsOnTheFake())

    const outcome = answer(room, `#${card}`, 'resume from the handoff')

    expect(outcome, outcome.detail).toMatchObject({ kind: 'done', detail: expect.stringContaining(`bound to card #${card} as a decision`) })
    expect(decisionsOn(room, card)).toEqual(['resume from the handoff'])
    expect(eventsOf(room.bench.db, CARD_HELD)).toHaveLength(1)
    expect(eventsOf(room.bench.db, CARD_RELEASED)).toEqual([])
  })

  it('the command writes one request with the owner word, and a request without the word moves nothing', () => {
    const room = roomWithPr(1864, 1586)
    const before = eventCount(room.bench.db)
    for (const args of [[], ['Q1'], ['nonsense', 'words'], ['да', 'мержить'], ['Q1', '  '], ['Q1', '“', '”'], ['#1864', '«»']])
      expect(runOwnerAnswer(args, room.bench.db, room.channel, room.bench.clock.now(), line => room.lines.push(line), requestFromWindow.bind(null, WINDOW_REQUEST_BUS), ownerAnswerReads.bind(null, WINDOW_REQUEST_BUS))).toBe(2)
    expect(eventCount(room.bench.db)).toBe(before)
    expect(existsSync(room.channel)).toBe(false)

    const wait = waitOn(room, 1864, 1586, 'decision')
    requestFromWindow(WINDOW_REQUEST_BUS, room.bench.db, room.bench.clock.now().toISOString(), 'forged', { kind: 'owner.answer', id: wait, text: 'a forged answer', from: 'answer' })
    expect(busRun(room)).toMatchObject([{ kind: 'refused', detail: expect.stringContaining(answerWord(wait, 'a forged answer')) }])
    expect(stateOf(room, wait)).toBe('open')
    sayToOwnerChannel(room.channel, answerWord(wait, 'said once'), room.bench.clock.now())
    expect(answer(room, wait, 'said once').kind).toBe('done')
  })

  it('owner:answer Q1 without quotes and with smart quotes writes the same word', () => {
    const room = roomWithPr(1864, 1586)
    const said = [['Q1', 'да', 'мержить'], ['Q1', '“да мержить”'], ['Q1', '«да', 'мержить»'], ['Q1', '‘да мержить’'], ['Q1', 'да мержить']]
    for (const args of said)
      expect(runOwnerAnswer(args, room.bench.db, room.channel, room.bench.clock.now(), line => room.lines.push(line), requestFromWindow.bind(null, WINDOW_REQUEST_BUS), ownerAnswerReads.bind(null, WINDOW_REQUEST_BUS))).toBe(0)

    expect(eventsOf(room.bench.db, WINDOW_REQUEST)).toEqual(said.map(() => expect.objectContaining({ kind: 'owner.answer', id: 'Q1', text: 'да мержить' })))
    const words = readdirSync(room.channel).filter(file => file.endsWith('.md')).map(file => readFileSync(path.join(room.channel, file), 'utf8'))
    expect(words).toHaveLength(said.length)
    for (const word of words)
      expect(word).toContain(answerWord('Q1', 'да мержить'))
  })

  it('a word naming the wait with other words than the request moves nothing and stays unused', () => {
    const room = roomWithPr(1864, 1586)
    const wait = waitOn(room, 1864, 1586, 'decision')
    const said = sayToOwnerChannel(room.channel, answerWord(wait, 'the words the owner said'), room.bench.clock.now())
    requestFromWindow(WINDOW_REQUEST_BUS, room.bench.db, room.bench.clock.now().toISOString(), 'altered', { kind: 'owner.answer', id: wait, text: 'other words in the request', from: 'answer' })

    expect(busRun(room)).toMatchObject([{ kind: 'refused', detail: expect.stringContaining(answerWord(wait, 'other words in the request')) }])
    expect(stateOf(room, wait)).toBe('open')
    expect(decisionsOn(room, 1864)).toEqual([])
    expect(existsSync(said)).toBe(true)
  })

  it('owner:answer on a merge wait is refused with the merge line, and the wait stays open', () => {
    const [card, pr] = [1870, 1594]
    const room = roomWithPr(card, pr)
    const wait = openOwnerWait(room.bench.db, room.bench.clock.now().toISOString(), 'policy', { need: 'merge', text: `PR #${pr} of card #${card} waits for the owner's merge`, card, pr })
    reduce(room.bench.db, 'pending', projectionsOnTheFake())

    expect(runOwnerAnswer([wait, 'merged by hand'], room.bench.db, room.channel, room.bench.clock.now(), line => room.lines.push(line), requestFromWindow.bind(null, WINDOW_REQUEST_BUS), ownerAnswerReads.bind(null, WINDOW_REQUEST_BUS))).toBe(2)

    expect(room.lines.join('\n')).toContain(`closes when PR #${pr} merges, not on an answer; the owner runs: merge PR #${pr} (owner)`)
    expect(stateOf(room, wait)).toBe('open')
    expect(decisionsOn(room, card)).toEqual([])
  })
})
