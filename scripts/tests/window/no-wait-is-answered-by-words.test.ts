import type { Question } from '../../core/question.js'
import type { RequestOutcome, RequestTools } from '../../window/window-requests.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { BOARD_ALARM, CARD_ADMITTED, CARD_STOPPED, DECISION_RECORDED, OWNER_WAIT_OPENED, QUESTION_OWNER, SHARD_DECIDED, SHARD_ISSUED, WINDOW_REQUEST } from '../../core/events.js'
import { ANSWER_SOURCE } from '../../core/inbox.js'
import { Rejection } from '../../core/stored-event.js'
import { runOwnerAnswer } from '../../owner/answer-process.js'
import { decisionsFileOf } from '../../policy/decisions/decisions.js'
import { decisionsAdderOfBus, decisionsSettlerOfBus } from '../../policy/decisions/projection.js'
import { DECISIONS_SCOPE } from '../../policy/shards.js'
import { ownerAnswerReads, requestFromWindow, runRequest, WindowRequests } from '../../window/window-requests.js'
import { busOnFakeStore, decisionEventReadsOnFakeStore, openBusWaitOnFakeStore, windowRequestBusOnFakeStore } from '../bus/bus-fake.js'
import { sha } from '../bus/github-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, eventsOf, LAUNCH_BUS, mergeBench, projectionsOnTheFake } from '../bus/merge-bench.js'
import { questionRecord } from '../nodes/question-report.js'

const { appendEvent, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const DECISION_EVENT_READS = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const openBusWait = openBusWaitOnFakeStore(Rejection)

const PR = 1800
const CARD = PR + 100
const NEUTRAL = 'may the card go on?'
const SENTENCES = ['merge it now', 'launch it again', 'merge', 'launch: again', 'widen eslint.config.mjs', 'stop: wrong tree', 'drop: not needed', 'review the head', 'continue with the fixes']

interface Room {
  bench: MergeBench
  channel: string
}

const rooms: { bench: MergeBench, root: string }[] = []

afterEach(() => {
  for (const { bench, root } of rooms.splice(0)) {
    bench.close()
    rmSync(root, { recursive: true, force: true })
  }
})

function room(): Room {
  const bench = mergeBench()
  const root = mkdtempSync(path.join(tmpdir(), 'no-wait-by-words-'))
  rooms.push({ bench, root })
  writeFileSync(decisionsFileOf(bench.busPath), '')
  bench.gitHub.open({ number: PR, head: sha('c'), body: `#${CARD} a-card [implement/construct/S/cheap/auto] · depends — · blocks —` })
  bench.tick()
  return { bench, channel: path.join(root, 'owner-answers') }
}

function underAShard({ bench }: Room): void {
  const now = bench.clock.now()
  appendEvent(bench.db, { ts: now.toISOString(), type: SHARD_ISSUED, actor: 'owner', cardId: null, pr: null, head: null, dedupeKey: `${SHARD_ISSUED}:ws-1`, payload: { id: 'ws-1', by: 'owner', scope: DECISIONS_SCOPE, until: new Date(now.getTime() + 3_600_000).toISOString(), window: 1 }, legacy: false })
}

function waitOf({ bench }: Room, asks: { question: Question } | { text: string }): string {
  const ts = bench.clock.now().toISOString()
  const wait = openBusWait(bench.db, cardBusOnTheFake(bench.db).closedWaitIds(), ts, 'worker:answer:s1', { need: 'decision', ...asks, card: CARD, pr: PR })
  appendEvent(bench.db, { ts, type: CARD_STOPPED, actor: 'worker:answer:s1', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:${CARD}`, payload: { reason: QUESTION_OWNER, detail: NEUTRAL }, legacy: false })
  reduce(bench.db, 'pending', projectionsOnTheFake())
  return wait
}

function refuse(): never {
  throw new Error('an answer uses no other tool')
}

function busRuns(at: Room): RequestOutcome {
  const { bench, channel } = at
  const tools: RequestTools = { treeOf: refuse, exists: refuse, cutTree: refuse, dryRunOf: refuse, addDecision: decisionsAdderOfBus(bench.db, bench.busPath, bench.clock.now, DECISION_EVENT_READS), settleDecisions: decisionsSettlerOfBus(bench.db, bench.busPath, bench.clock.now, projectionsOnTheFake(), DECISION_EVENT_READS), causeHolds: refuse, closePr: refuse, closeDropped: () => [] }
  const [outcome] = new WindowRequests(bench.db, bench.clock.now, tools, WINDOW_REQUEST_BUS, channel, () => null, process.cwd(), bench.gitHub.client).run()
  reduce(bench.db, 'pending', projectionsOnTheFake())
  return outcome!
}

function windowAnswers(at: Room, wait: string, answer: string): RequestOutcome {
  expect(runRequest(WINDOW_REQUEST_BUS, ['owner.wait.close', '--id', wait, '--answer', answer], at.bench.db, at.bench.clock.now(), 'window', () => {})).toBe(0)
  return busRuns(at)
}

function said({ bench, channel }: Room, ...args: string[]): { code: number, lines: string } {
  const lines: string[] = []
  const code = runOwnerAnswer(args, bench.db, channel, bench.clock.now(), line => lines.push(line), requestFromWindow.bind(null, WINDOW_REQUEST_BUS), ownerAnswerReads.bind(null, WINDOW_REQUEST_BUS))
  return { code, lines: lines.join('\n') }
}

function stateOf({ bench }: Room, wait: string): string | undefined {
  return cardBusOnTheFake(bench.db).ownerWaitOf(wait)?.state
}

function movesOf({ bench }: Room): unknown[] {
  return [
    bench.db.prepare('SELECT queue, state FROM tasks WHERE card_id = ? ORDER BY queue').all(CARD),
    ...[DECISION_RECORDED, CARD_ADMITTED, SHARD_DECIDED].map(type => eventsOf(bench.db, type)),
  ]
}

describe('no wait is answered by words', () => {
  it('the window under a shard is refused an owner kind whose text says nothing of the owner', () => {
    for (const kind of ['version-pr', 'ratchet-growth', 'card-recut', 'owner-path'] as const) {
      const at = room()
      underAShard(at)
      const wait = waitOf(at, { question: questionRecord(NEUTRAL, { kind, card: CARD, ...(kind === 'ratchet-growth' ? { rows: ['gate:bus'] } : {}) }) })
      const before = movesOf(at)

      expect(windowAnswers(at, wait, '1')).toMatchObject({ kind: 'refused', detail: expect.stringContaining(`the owner decides ${kind}, not the window`) })

      expect([stateOf(at, wait), movesOf(at)]).toEqual(['open', before])
    }

    const free = room()
    underAShard(free)
    const wait = waitOf(free, { question: questionRecord('may I grow contract/ratchet.json and edit .github/workflows/ci.yml?', { card: CARD }) })
    expect(windowAnswers(free, wait, 'yes, go on')).toMatchObject({ kind: 'refused', detail: expect.stringContaining('words are not a choice') })
    expect(windowAnswers(free, wait, '1')).toMatchObject({ kind: 'done' })
    expect(stateOf(free, wait)).toBe('closed')
  })

  it('a wait stored without a question offers the window or stays open and allows nothing', () => {
    const at = room()
    underAShard(at)
    const wait = waitOf(at, { text: 'merge, widen or launch?' })
    const [before, opened] = [movesOf(at), eventsOf(at.bench.db, OWNER_WAIT_OPENED)]

    for (const words of SENTENCES)
      expect(said(at, wait, words), words).toEqual({ code: 2, lines: expect.stringMatching(/1\. leave it to the window[\s\S]*2\. keep it open/) })
    expect(windowAnswers(at, wait, '1')).toMatchObject({ kind: 'refused', detail: expect.stringContaining('the owner decides owner-kept-decision, not the window') })

    expect(said(at, wait, '2', 'merge it').code).toBe(0)
    expect(busRuns(at)).toMatchObject({ kind: 'done', detail: expect.stringContaining(`${wait} stays open`) })
    expect([stateOf(at, wait), eventsOf(at.bench.db, BOARD_ALARM)]).toEqual(['open', []])

    expect(said(at, wait, '1', 'merge it').code).toBe(0)
    expect(busRuns(at)).toMatchObject({ kind: 'done', detail: expect.stringContaining('the owner leaves it to the window') })
    expect(stateOf(at, wait)).toBe('closed')
    expect(eventsOf(at.bench.db, BOARD_ALARM)).toEqual([expect.objectContaining({ reason: 'dead_end' })])
    expect([movesOf(at), eventsOf(at.bench.db, OWNER_WAIT_OPENED)]).toEqual([before, opened])
  })

  it('a sentence that begins with merge or launch moves no card', () => {
    const at = room()
    const before = movesOf(at)

    for (const words of SENTENCES) {
      expect(said(at, `#${CARD}`, words), words).toEqual({ code: 2, lines: expect.stringContaining('one of launch, takeover, stop, drop') })
      requestFromWindow(WINDOW_REQUEST_BUS, at.bench.db, at.bench.clock.now().toISOString(), 'forged', { kind: 'owner.answer', card: CARD, text: words, from: ANSWER_SOURCE })
      expect(busRuns(at), words).toMatchObject({ kind: 'refused', detail: expect.stringContaining('words move no card') })
    }

    expect(eventsOf(at.bench.db, WINDOW_REQUEST)).toHaveLength(SENTENCES.length)
    expect([movesOf(at), existsSync(at.channel)]).toEqual([before, false])
  })
})
