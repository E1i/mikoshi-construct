import type { Answer } from '../../core/question.js'
import type { RequestOutcome, RequestTools } from '../../window/window-requests.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { GENERAL_DECISION_TARGET } from '../../core/consumer-commands.js'
import { CARD_HELD, CARD_RELEASED, WINDOW_REQUEST } from '../../core/events.js'
import { ANSWER_SOURCE, OWNER } from '../../core/inbox.js'
import { all as pullRequests } from '../../core/pr-readings.js'
import { Rejection } from '../../core/stored-event.js'
import { roundLimitQuestion } from '../../nodes/review/round-limit-question.js'
import { runOwnerAnswer } from '../../owner/answer-process.js'
import { sayToOwnerChannel } from '../../owner/channel.js'
import { decisionsFileOf } from '../../policy/decisions/decisions.js'
import { decisionsAdderOfBus, decisionsSettlerOfBus } from '../../policy/decisions/projection.js'
import { closedByRounds } from '../../policy/round-limit-decision.js'
import { decisionsInForceAt } from '../../policy/shards.js'
import { answerLine } from '../../window/requests/asked-question.js'
import { ownerAnswerReads, requestFromWindow, WindowRequests } from '../../window/window-requests.js'
import { busOnFakeStore, decisionEventReadsOnFakeStore, openOwnerWaitOnFakeStore, roundReadsOnFakeStore, windowRequestBusOnFakeStore } from '../bus/bus-fake.js'
import { sha } from '../bus/github-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, eventCount, eventsOf, LAUNCH_BUS, liveBench, projectionsOnTheFake, spendReviewRounds } from '../bus/merge-bench.js'
import { questionRecord } from '../nodes/question-report.js'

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
const QUESTION_ID = 'the question of the wait'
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
  const question = questionRecord(`card #${card} waits for the owner on reason ${reason}`, { id: QUESTION_ID, card })
  const wait = openOwnerWait(room.bench.db, room.bench.clock.now().toISOString(), 'policy', { need, question, card, pr, ...(need === 'command' ? { command: `pnpm bus:request amend --card ${card}` } : {}), lift: { on: ['owner-answer'] } })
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

function said(room: Room, ...args: string[]): number {
  return runOwnerAnswer(args, room.bench.db, room.channel, room.bench.clock.now(), line => room.lines.push(line), requestFromWindow.bind(null, WINDOW_REQUEST_BUS), ownerAnswerReads.bind(null, WINDOW_REQUEST_BUS))
}

function answer(room: Room, ...args: string[]): RequestOutcome {
  expect(said(room, ...args), room.lines.join('\n')).toBe(0)
  const [outcome] = busRun(room)
  return outcome!
}

function stateOf(room: Room, wait: string): string {
  return (room.bench.db.prepare('SELECT state FROM owner_waits WHERE id = ?').get(wait) as { state: string }).state
}

function decisionsOn(room: Room, card: number): string[] {
  return decisionsInForceAt(room.bench.db, room.bench.clock.now()).filter(decision => decision.cards.includes(card)).map(decision => decision.text.replace(OWNER_MARK, ''))
}

function recorded(comment: string): Answer {
  return { contract: 1, question: QUESTION_ID, option: 1, by: 'owner', comment }
}

describe('owner:answer <Q> <option> and a general decision', () => {
  it.each(Object.entries(FIXTURES))('the waits of 2026-11-12 close through one command each: %s', (_name, fixture) => {
    const room = roomWithPr(fixture.card, fixture.pr)
    const waits = Array.from({ length: fixture.waits }, (_, reason) => waitOn(room, fixture.card, fixture.pr, fixture.need, reason))

    expect(said(room, `#${fixture.card}`, 'the', 'second', 'path')).toBe(2)
    for (const wait of waits)
      expect(room.lines.join('\n')).toContain(`${wait} is open on the card`)
    expect(waits.map(wait => stateOf(room, wait))).toEqual(waits.map(() => 'open'))

    for (const [at, wait] of waits.entries()) {
      const outcome = answer(room, wait, '1', `path ${at}`)
      expect(outcome, outcome.detail).toMatchObject({ kind: 'done', detail: expect.stringContaining(`closed ${wait}: option 1`) })
      expect(stateOf(room, wait)).toBe('closed')
    }
    expect(decisionsOn(room, fixture.card)).toEqual(waits.map((wait, at) => `${wait}: option 1 — as asked and commented: "yes: the card goes on — path ${at}"`))

    expect(said(room, waits.at(-1)!, '1')).toBe(2)
    expect(room.lines.at(-1)).toContain(`${waits.at(-1)!} is no open owner wait; nothing written`)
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

  it('a general decision with a card binds the words as a decision, once, beside a leased answer task', () => {
    const [card, pr] = [1950, 1586]
    const room = roomWithPr(card, pr)
    const ts = room.bench.clock.now().toISOString()
    queueTask(room.bench.db, ts, { queue: 'answer', cardId: card, pr, head: HEAD })
    expect(leaseNext(room.bench.db, pullRequests(room.bench.db), ts, 'answer', 'worker:answer:worker-1')).not.toBeNull()

    const outcome = answer(room, GENERAL_DECISION_TARGET, `#${card}`, 'keep the stop word in the CLI')

    expect(outcome.kind, outcome.detail).toBe('done')
    expect(decisionsOn(room, card)).toEqual(['keep the stop word in the CLI'])
    expect(readdirSync(room.channel).filter(file => file.endsWith('.md'))).toHaveLength(0)
    expect(answer(room, GENERAL_DECISION_TARGET, `#${card}`, 'keep the stop word in the CLI').kind).toBe('done')
    expect(decisionsOn(room, card)).toEqual(['keep the stop word in the CLI'])
  })

  it('a general decision records its words and moves nothing: the wait stays open and the card stays held', () => {
    const [card, pr] = [1916, 1586]
    const room = roomWithPr(card, pr)
    const wait = waitOn(room, card, pr, 'decision')
    appendEvent(room.bench.db, { ts: room.bench.clock.now().toISOString(), type: CARD_HELD, actor: OWNER, cardId: card, pr: null, head: null, dedupeKey: `${CARD_HELD}:${card}`, payload: { request: 1, reason: 'held' }, legacy: false })
    reduce(room.bench.db, 'pending', projectionsOnTheFake())

    const outcome = answer(room, GENERAL_DECISION_TARGET, `#${card}`, 'launch it and resume from the handoff')

    expect(outcome.kind, outcome.detail).toBe('done')
    expect(decisionsOn(room, card)).toEqual(['launch it and resume from the handoff'])
    expect(stateOf(room, wait)).toBe('open')
    expect(eventsOf(room.bench.db, WINDOW_REQUEST)).toEqual([expect.objectContaining({ kind: 'decisions:add' })])
    expect(eventsOf(room.bench.db, CARD_HELD)).toHaveLength(1)
    expect(eventsOf(room.bench.db, CARD_RELEASED)).toEqual([])
  })

  it('the command writes one request with the owner option, and a request in words moves nothing', () => {
    const room = roomWithPr(1864, 1586)
    const before = eventCount(room.bench.db)
    for (const args of [[], ['Q1'], ['nonsense', 'words'], ['да', 'мержить'], ['Q1', '  '], ['Q1', '“', '”'], ['#1864', '«»']])
      expect(said(room, ...args)).toBe(2)
    expect(eventCount(room.bench.db)).toBe(before)
    expect(existsSync(room.channel)).toBe(false)

    const wait = waitOn(room, 1864, 1586, 'decision')
    requestFromWindow(WINDOW_REQUEST_BUS, room.bench.db, room.bench.clock.now().toISOString(), 'forged', { kind: 'owner.answer', id: wait, text: 'a forged answer', from: ANSWER_SOURCE })
    expect(busRun(room)).toMatchObject([{ kind: 'refused', detail: expect.stringContaining('words are not a choice') }])
    expect(stateOf(room, wait)).toBe('open')
    expect(answer(room, wait, '1', 'said once').kind).toBe('done')
  })

  it('a comment without quotes and with smart quotes writes the same record', () => {
    const room = roomWithPr(1864, 1586)
    const wait = waitOn(room, 1864, 1586, 'decision')
    const comments = [['да', 'мержить'], ['“да мержить”'], ['«да', 'мержить»'], ['‘да мержить’'], ['да мержить']]
    for (const comment of comments)
      expect(said(room, wait, '1', ...comment)).toBe(0)

    expect(eventsOf(room.bench.db, WINDOW_REQUEST)).toEqual(comments.map(() => expect.objectContaining({ kind: 'owner.answer', id: wait, answer: recorded('да мержить') })))
    const words = readdirSync(room.channel).filter(file => file.endsWith('.md')).map(file => readFileSync(path.join(room.channel, file), 'utf8'))
    expect(words).toHaveLength(comments.length)
    for (const word of words)
      expect(word).toContain(answerLine(wait, recorded('да мержить')))
  })

  it('an owner line with another record than the request moves nothing and stays unused', () => {
    const room = roomWithPr(1864, 1586)
    const wait = waitOn(room, 1864, 1586, 'decision')
    const word = sayToOwnerChannel(room.channel, answerLine(wait, recorded('the words the owner said')), room.bench.clock.now())
    const altered = recorded('other words in the request')
    requestFromWindow(WINDOW_REQUEST_BUS, room.bench.db, room.bench.clock.now().toISOString(), 'altered', { kind: 'owner.answer', id: wait, answer: altered, from: ANSWER_SOURCE })

    expect(busRun(room)).toMatchObject([{ kind: 'refused', detail: expect.stringContaining(answerLine(wait, altered)) }])
    expect(stateOf(room, wait)).toBe('open')
    expect(decisionsOn(room, 1864)).toEqual([])
    expect(existsSync(word)).toBe(true)
  })

  it('words on a merge wait stored without a question are refused with its options, and the wait stays open', () => {
    const [card, pr] = [1870, 1594]
    const room = roomWithPr(card, pr)
    const wait = openOwnerWait(room.bench.db, room.bench.clock.now().toISOString(), 'policy', { need: 'merge', text: `PR #${pr} of card #${card} waits for the owner's merge`, card, pr })
    reduce(room.bench.db, 'pending', projectionsOnTheFake())

    expect(said(room, wait, 'merged by hand')).toBe(2)

    expect(room.lines.join('\n')).toContain('1. leave it to the window')
    expect(stateOf(room, wait)).toBe('open')
    expect(decisionsOn(room, card)).toEqual([])
  })
})
