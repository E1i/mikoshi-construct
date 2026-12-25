import type { Question } from '../../core/question.js'
import type { RequestOutcome, RequestTools } from '../../window/window-requests.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { lostRecutQuestion } from '../../core/bus-questions.js'
import { BOARD_ALARM, CARD_STOPPED, QUESTION_OWNER, SHARD_DECIDED, SHARD_ISSUED } from '../../core/events.js'
import { ANSWER_SOURCE } from '../../core/inbox.js'
import { chosenOption } from '../../core/question.js'
import { Rejection } from '../../core/stored-event.js'
import { roundLimitQuestion } from '../../nodes/review/round-limit-question.js'
import { runOwnerAnswer } from '../../owner/answer-process.js'
import { USED_WORD } from '../../owner/channel.js'
import { decisionsFileOf } from '../../policy/decisions/decisions.js'
import { decisionsAdderOfBus, decisionsSettlerOfBus } from '../../policy/decisions/projection.js'
import { allowMergeOfPrAtHead, closedByRounds, mergeDecidedPastRoundLimit } from '../../policy/round-limit-decision.js'
import { DECISIONS_SCOPE, decisionsInForceAt } from '../../policy/shards.js'
import { ownerAnswerReads, requestFromWindow, runRequest, WindowRequests } from '../../window/window-requests.js'
import { busOnFakeStore, decisionEventReadsOnFakeStore, openBusWaitOnFakeStore, roundReadsOnFakeStore, windowRequestBusOnFakeStore } from '../bus/bus-fake.js'
import { sha } from '../bus/github-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, eventsOf, LAUNCH_BUS, mergeBench, projectionsOnTheFake, spendReviewRounds } from '../bus/merge-bench.js'

const DECISION_EVENT_READS = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)
const RULE_READS = roundReadsOnFakeStore(Rejection)
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const openBusWait = openBusWaitOnFakeStore(Rejection)
const { appendEvent } = busOnFakeStore(DatabaseSync, Rejection)

const PR = 2044
const CARD = 2404
const HEAD = sha('a')
const NEW_HEAD = sha('b')
const CARD_LINE = `#${CARD} a-card [implement/netwatch/M/cheap/auto] · depends — · blocks —`
const FINDING = 'scripts/a.ts:rowsOf drops the second row'
const STOP = { cardId: CARD, pr: PR, head: HEAD, line: `PR #${PR} reached the review round limit (D-104).`, blocking: [FINDING], repeats: false, offersACut: true }
const ASKED = roundLimitQuestion(STOP)
const [ACCEPT, ROUND, CUT, CLOSE] = ['1', '2', '3', '4'] as const
const CONTINUE_FIXES = `continue-fixes PR #${PR} at ${HEAD}`
const OWNER_MARK = /^\[owner\] /

type Adder = RequestTools['addDecision']

interface Room {
  bench: MergeBench
  channel: string
  wait: string
}

const closers: (() => void)[] = []

afterEach(() => {
  closers.splice(0).forEach(close => close())
})

function asked(question: Question = ASKED): Room {
  const root = mkdtempSync(path.join(tmpdir(), 'round-limit-options-'))
  const bench = mergeBench()
  closers.push(() => bench.close(), () => rmSync(root, { recursive: true, force: true }))
  writeFileSync(decisionsFileOf(bench.busPath), '')
  spendReviewRounds(bench, PR, HEAD, CARD)
  bench.gitHub.open({ number: PR, head: HEAD, body: CARD_LINE, review: 'failure' })
  bench.tick()
  const wait = openBusWait(bench.db, [], bench.clock.now().toISOString(), 'worker:review:s1', { need: 'decision', question, card: CARD, pr: PR, lift: { on: ['decision', 'amend', 'pr-merged'] } })
  bench.tick()
  return { bench, channel: path.join(root, 'channel'), wait }
}

function refuse(): never {
  throw new Error('an answer uses no other tool')
}

function busRuns({ bench, channel }: Room, adder: (add: Adder) => Adder = add => add): RequestOutcome {
  const tools: RequestTools = { treeOf: refuse, exists: refuse, cutTree: refuse, dryRunOf: refuse, addDecision: adder(decisionsAdderOfBus(bench.db, bench.busPath, bench.clock.now, DECISION_EVENT_READS)), settleDecisions: decisionsSettlerOfBus(bench.db, bench.busPath, bench.clock.now, projectionsOnTheFake(), DECISION_EVENT_READS), causeHolds: refuse, closePr: refuse, closeDropped: () => [] }
  const [outcome] = new WindowRequests(bench.db, bench.clock.now, tools, WINDOW_REQUEST_BUS, channel, () => null, process.cwd(), bench.gitHub.client).run()
  bench.tick()
  return outcome!
}

function answered(room: Room, args: readonly string[], adder?: (add: Adder) => Adder): RequestOutcome {
  const { bench, channel } = room
  expect(runOwnerAnswer(args, bench.db, channel, bench.clock.now(), () => {}, requestFromWindow.bind(null, WINDOW_REQUEST_BUS), ownerAnswerReads.bind(null, WINDOW_REQUEST_BUS))).toBe(0)
  return busRuns(room, adder)
}

function decisionsOn({ bench }: Room): string[] {
  return decisionsInForceAt(bench.db, bench.clock.now()).filter(decision => decision.cards.includes(CARD)).map(decision => decision.text.replace(OWNER_MARK, ''))
}

function queued({ bench }: Room, queue: string): { pr: number | null, head: string | null }[] {
  return bench.db.prepare(`SELECT pr, head FROM tasks WHERE queue = ? AND card_id = ? AND state = 'queued'`).all(queue, CARD) as { pr: number | null, head: string | null }[]
}

function mergeAllowed({ bench }: Room, head: string): boolean {
  return mergeDecidedPastRoundLimit(bench.db, RULE_READS, bench.clock.now().toISOString(), PR, head) !== null
}

function anotherRound({ bench }: Room, head: string): boolean {
  return !closedByRounds(bench.db, RULE_READS, bench.clock.now().toISOString(), 'answer', PR, head)
}

function stateOf({ bench }: Room, wait: string): string | undefined {
  return cardBusOnTheFake(bench.db).ownerWaitOf(wait)?.state
}

function unusedWords({ channel }: Room): number {
  return readdirSync(channel).filter(file => !file.endsWith(USED_WORD)).length
}

function headMoves({ bench }: Room): void {
  bench.gitHub.open({ number: PR, head: NEW_HEAD, body: CARD_LINE, review: 'failure' })
  bench.tick()
}

function liveShardOverAStop({ bench }: Room): void {
  const now = bench.clock.now()
  appendEvent(bench.db, { ts: now.toISOString(), type: SHARD_ISSUED, actor: 'owner', cardId: null, pr: null, head: null, dedupeKey: `${SHARD_ISSUED}:ws-1`, payload: { id: 'ws-1', by: 'owner', scope: DECISIONS_SCOPE, until: new Date(now.getTime() + 3_600_000).toISOString(), window: 1 }, legacy: false })
  appendEvent(bench.db, { ts: now.toISOString(), type: CARD_STOPPED, actor: 'worker:answer:s1', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:${CARD}`, payload: { reason: QUESTION_OWNER, detail: 'may the retry back off?' }, legacy: false })
  bench.tick()
}

describe('the round limit is answered by an option', () => {
  it('each option of the round limit writes its decision for the head the question names', () => {
    const accepted = asked()
    const merge = answered(accepted, [accepted.wait, ACCEPT])
    expect(merge.kind, merge.detail).toBe('done')
    expect(decisionsOn(accepted)).toEqual([expect.stringContaining(`${allowMergeOfPrAtHead(PR, HEAD)} — ${accepted.wait}: option 1`)])
    expect([mergeAllowed(accepted, HEAD), mergeAllowed(accepted, NEW_HEAD), anotherRound(accepted, HEAD)]).toEqual([true, false, false])
    expect(queued(accepted, 'merge')).toEqual([{ pr: PR, head: HEAD }])

    const fixed = asked()
    const round = answered(fixed, [fixed.wait, ROUND])
    expect(round.kind, round.detail).toBe('done')
    expect(decisionsOn(fixed)).toEqual([expect.stringContaining(`${CONTINUE_FIXES}: ${fixed.wait}: option 2`)])
    expect([mergeAllowed(fixed, HEAD), anotherRound(fixed, HEAD), anotherRound(fixed, NEW_HEAD)]).toEqual([false, true, false])
    expect(queued(fixed, 'merge')).toEqual([])

    for (const room of [accepted, fixed])
      expect(stateOf(room, room.wait)).toBe('closed')
  })

  it.each([[CUT, 'cut the rest into a new card'], [CLOSE, 'close it']])('option %s allows no merge and no round, and hands the window its words: %s', (option, label) => {
    const room = asked()

    const outcome = answered(room, [room.wait, option])

    expect(outcome.kind, outcome.detail).toBe('done')
    expect(decisionsOn(room)).toEqual([expect.stringContaining(`${room.wait}: option ${option} — as asked and commented: "${label}`)])
    expect([mergeAllowed(room, HEAD), anotherRound(room, HEAD)]).toEqual([false, false])
    expect(eventsOf(room.bench.db, BOARD_ALARM)).toContainEqual(expect.objectContaining({ detail: expect.stringContaining('the owner leaves it to the window') }))
    expect(stateOf(room, room.wait)).toBe('closed')
  })

  it.each([[ACCEPT, 'continue with the fixes'], [ROUND, 'merge it now']])('a comment never changes option %s: %s', (option, comment) => {
    const room = asked()

    expect(answered(room, [room.wait, option, comment]).kind).toBe('done')

    expect([mergeAllowed(room, HEAD), anotherRound(room, HEAD)]).toEqual(option === ACCEPT ? [true, false] : [false, true])
  })

  it('an answer after the head moved writes no decision and names the new head', () => {
    for (const option of [ACCEPT, ROUND, CUT, CLOSE]) {
      const room = asked()
      headMoves(room)

      const outcome = answered(room, [room.wait, option])

      expect(outcome.kind).toBe('refused')
      expect(outcome.detail).toContain(`${room.wait} asks about PR #${PR} at ${HEAD}, and its head is now ${NEW_HEAD}; no decision is written`)
      expect(outcome.detail).toContain(`"[owner] ${allowMergeOfPrAtHead(PR, NEW_HEAD)}"`)
      expect([decisionsOn(room), queued(room, 'merge'), stateOf(room, room.wait), unusedWords(room)]).toEqual([[], [], 'open', 1])
      expect([HEAD, NEW_HEAD].map(head => mergeAllowed(room, head) || anotherRound(room, head))).toEqual([false, false])
    }
  })

  it('the question of a cut that needs a decision binds to its head too', () => {
    const recut = { ...lostRecutQuestion(CARD, PR, STOP.line, 'the owner decides'), at: { pr: PR, head: HEAD } }
    const kept = asked(recut)
    expect(answered(kept, [kept.wait, '2']).kind).toBe('done')
    expect(anotherRound(kept, HEAD)).toBe(true)

    const moved = asked(recut)
    headMoves(moved)
    expect(answered(moved, [moved.wait, '3'])).toMatchObject({ kind: 'refused', detail: expect.stringContaining(NEW_HEAD) })
    expect(decisionsOn(moved)).toEqual([])
  })

  it('the window cannot answer the round limit under a shard', () => {
    const room = asked()
    liveShardOverAStop(room)
    const { bench, wait } = room
    const byTheWindow = { contract: 1, question: ASKED.id, option: 1, by: 'window', comment: null } as const

    expect(chosenOption(ASKED, byTheWindow)).toEqual({ refused: ['answer.by: the owner decides round-limit, not the window'] })
    requestFromWindow(WINDOW_REQUEST_BUS, bench.db, bench.clock.now().toISOString(), 'window', { kind: 'owner.answer', id: wait, answer: byTheWindow, from: ANSWER_SOURCE })
    expect(busRuns(room)).toMatchObject({ kind: 'refused', detail: expect.stringContaining('the owner decides round-limit, not the window') })
    for (const [answer, why] of [['1', 'the owner decides round-limit, not the window'], ['merge', 'words are not a choice']] as const) {
      expect(runRequest(WINDOW_REQUEST_BUS, ['owner.wait.close', '--id', wait, '--answer', answer], bench.db, bench.clock.now(), 'window', () => {})).toBe(0)
      expect(busRuns(room)).toMatchObject({ kind: 'refused', detail: expect.stringContaining(why) })
    }

    expect([decisionsOn(room), stateOf(room, wait), eventsOf(bench.db, SHARD_DECIDED)]).toEqual([[], 'open', []])
  })

  it('words said to the card name its open wait and move nothing', () => {
    const room = asked()
    const { bench, channel, wait } = room
    const lines: string[] = []

    expect(runOwnerAnswer([`#${CARD}`, 'merge'], bench.db, channel, bench.clock.now(), line => lines.push(line), requestFromWindow.bind(null, WINDOW_REQUEST_BUS), ownerAnswerReads.bind(null, WINDOW_REQUEST_BUS))).toBe(2)

    expect(lines.join('\n')).toContain('words move nothing')
    expect(lines.join('\n')).toContain(`${wait} is open on the card`)
    expect([decisionsOn(room), stateOf(room, room.wait)]).toEqual([[], 'open'])
  })

  it('a chosen merge of a pull request closed since closes the wait and allows nothing', () => {
    const room = asked()
    room.bench.gitHub.close(PR, false)
    room.bench.tick()

    expect(answered(room, [room.wait, ACCEPT])).toMatchObject({ kind: 'done', detail: expect.stringContaining('so no merge task is queued') })

    expect([mergeAllowed(room, HEAD), queued(room, 'merge'), stateOf(room, room.wait)]).toEqual([false, [], 'closed'])
  })

  it('an allow-merge that is not written leaves the wait open and the owner word unused', () => {
    const room = asked()

    const outcome = answered(room, [room.wait, ACCEPT], add => args => args.some(arg => arg.includes('allow-merge')) ? { code: 1, lines: ['decisions:add refused the allow-merge'] } : add(args))

    expect(outcome).toMatchObject({ kind: 'refused', detail: expect.stringContaining('decisions:add refused the allow-merge') })
    expect([decisionsOn(room), queued(room, 'merge'), stateOf(room, room.wait), unusedWords(room)]).toEqual([[], [], 'open', 1])
  })
})
