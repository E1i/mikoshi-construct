import type { OptionAction, Question } from '../../core/question.js'
import type { RequestTools } from '../../window/window-requests.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { BOARD_ALARM, CARD_ADMITTED, CARD_STARTED, OWNER_WAIT_CLOSED, REVIEW_RECORDED, WINDOW_REQUEST } from '../../core/events.js'
import { Rejection } from '../../core/stored-event.js'
import { roundLimitQuestion } from '../../nodes/review/round-limit-question.js'
import { runOwnerAnswer } from '../../owner/answer-process.js'
import { decisionsFileOf } from '../../policy/decisions/decisions.js'
import { decisionsAdderOfBus, decisionsSettlerOfBus } from '../../policy/decisions/projection.js'
import { mergeDecidedPastRoundLimit, RECUT_ACTOR } from '../../policy/round-limit-decision.js'
import { decisionsInForceAt } from '../../policy/shards.js'
import { DEAD_END } from '../../supervisor/dead-ends.js'
import { ownerAnswerReads, requestFromWindow, WindowRequests } from '../../window/window-requests.js'
import { answerCandidatesOf } from '../bus/answer-detection.js'
import { busOnFakeStore, decisionEventReadsOnFakeStore, openBusWaitOnFakeStore, roundReadsOnFakeStore, windowRequestBusOnFakeStore } from '../bus/bus-fake.js'
import { sha } from '../bus/github-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, LAUNCH_BUS, mergeBench, projectionsOnTheFake, spendReviewRounds } from '../bus/merge-bench.js'
import { questionRecord } from '../nodes/question-report.js'

const { appendEvent, queueTask, reduce, supersedeTask } = busOnFakeStore(DatabaseSync, Rejection)
const DECISION_EVENT_READS = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)
const RULE_READS = roundReadsOnFakeStore(Rejection)
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const openBusWait = openBusWaitOnFakeStore(Rejection)

const PR = 1800
const CARD = PR + 100
const HEAD = sha('c')

interface Room {
  bench: MergeBench
  root: string
  channel: string
}

interface TaskRow {
  queue: string
  pr: number | null
  head: string | null
  task_key: string
  state: string
}

const rooms: Room[] = []

afterEach(() => {
  for (const { bench, root } of rooms.splice(0)) {
    bench.close()
    rmSync(root, { recursive: true, force: true })
  }
})

const ADMISSION = 'owner-answer-moves'
const CARDLESS_REQUEST = 17029654
const LOCK_WORDS = 'keep the lock and restart the bus'
const CARD_LINE = `#${CARD} a-card [implement/construct/S/cheap/auto] · depends — · blocks —`

function emptyRoom(): Room {
  const bench = mergeBench()
  const root = mkdtempSync(path.join(tmpdir(), 'owner-answer-moves-'))
  const made = { bench, root, channel: path.join(root, 'owner-answers') }
  rooms.push(made)
  writeFileSync(decisionsFileOf(bench.busPath), '')
  return made
}

function room(): Room {
  const made = emptyRoom()
  made.bench.gitHub.open({ number: PR, head: HEAD, body: CARD_LINE })
  made.bench.tick()
  return made
}

function roomBeforeAnyPr(): Room {
  const made = emptyRoom()
  appendEvent(made.bench.db, { ts: made.bench.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'policy', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${ADMISSION}`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: ADMISSION, text: CARD_LINE, textSha: textSha(CARD_LINE) }, legacy: false })
  made.bench.tick()
  return made
}

function refuse(): never {
  throw new Error('an owner answer uses no other tool')
}

function tools(at: Room): RequestTools {
  return { treeOf: refuse, exists: refuse, cutTree: refuse, dryRunOf: refuse, addDecision: decisionsAdderOfBus(at.bench.db, at.bench.busPath, at.bench.clock.now, DECISION_EVENT_READS), settleDecisions: decisionsSettlerOfBus(at.bench.db, at.bench.busPath, at.bench.clock.now, projectionsOnTheFake(), DECISION_EVENT_READS), causeHolds: refuse, closePr: refuse, closeDropped: () => [] }
}

function changesOn(at: Room, head: string): void {
  appendEvent(at.bench.db, { ts: at.bench.clock.now().toISOString(), type: REVIEW_RECORDED, actor: 'worker:review:session-1', cardId: CARD, pr: PR, head, dedupeKey: `${REVIEW_RECORDED}:changes-${head}`, payload: { head, verdict: 'changes', reviewer_session: 'session-1', findings: [] }, legacy: false })
}

function offering(action?: OptionAction, card: number | null = CARD): Question {
  return questionRecord('may the card go on?', { kind: 'owner-kept-decision', card, options: [{ label: 'go on', effect: 'the bus makes the move', ...(action === undefined ? {} : { action }) }, { label: 'stop here', effect: 'nothing moves' }] })
}

function decisionWait(at: Room, action: OptionAction, pr = PR): string {
  const wait = openBusWait(at.bench.db, cardBusOnTheFake(at.bench.db).closedWaitIds(), at.bench.clock.now().toISOString(), RECUT_ACTOR, { need: 'decision', question: offering(action), card: CARD, pr })
  reduce(at.bench.db, 'pending', projectionsOnTheFake())
  return wait
}

function waitWithoutAQuestion(at: Room): string {
  const wait = openBusWait(at.bench.db, cardBusOnTheFake(at.bench.db).closedWaitIds(), at.bench.clock.now().toISOString(), RECUT_ACTOR, { need: 'decision', text: `PR #${PR} of card #${CARD} waits for the owner`, card: CARD, pr: PR })
  reduce(at.bench.db, 'pending', projectionsOnTheFake())
  return wait
}

function roundLimitQuestionWait(at: Room): string {
  const question = roundLimitQuestion({ cardId: CARD, pr: PR, head: HEAD, line: `PR #${PR} reached the review round limit (D-104).`, blocking: ['scripts/a.ts:rowsOf drops the second row'], repeats: false, offersACut: false })
  const wait = openBusWait(at.bench.db, cardBusOnTheFake(at.bench.db).closedWaitIds(), at.bench.clock.now().toISOString(), RECUT_ACTOR, { need: 'decision', question, card: CARD, pr: PR })
  reduce(at.bench.db, 'pending', projectionsOnTheFake())
  return wait
}

function mergeWait(at: Room, action: OptionAction): string {
  const wait = openBusWait(at.bench.db, cardBusOnTheFake(at.bench.db).closedWaitIds(), at.bench.clock.now().toISOString(), 'worker:merge:s1', { need: 'merge', question: offering(action), card: CARD, pr: PR })
  reduce(at.bench.db, 'pending', projectionsOnTheFake())
  return wait
}

function cardlessWait(at: Room, need: 'decision' | 'command'): string {
  const asked = need === 'command' ? { command: 'rm .construct/bus.lock' } : { request: CARDLESS_REQUEST }
  const wait = openBusWait(at.bench.db, cardBusOnTheFake(at.bench.db).closedWaitIds(), at.bench.clock.now().toISOString(), 'policy', { need, question: offering(undefined, null), ...asked, lift: { on: ['owner-answer'] } })
  reduce(at.bench.db, 'pending', projectionsOnTheFake())
  return wait
}

function decisionsInForce(at: Room): { cards: readonly number[], text: string }[] {
  return decisionsInForceAt(at.bench.db, at.bench.clock.now()).map(({ cards, text }) => ({ cards, text }))
}

function sessionRuns(at: Room): void {
  expect(supersedeTask(at.bench.db, at.bench.clock.now().toISOString(), { queue: 'launch', cardId: CARD, generation: ADMISSION })).toBe(true)
  appendEvent(at.bench.db, { ts: at.bench.clock.now().toISOString(), type: CARD_STARTED, actor: 'worker:launch:node-1', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_STARTED}:owner-answer-moves`, payload: { session: 'card-session', worktree: `/trees/mc-${CARD}`, branch: `feat/card-${CARD}`, base: 'f'.repeat(40), pid: 4242, pgid: 4242, contour: 'cheap' }, legacy: false })
  reduce(at.bench.db, 'pending', projectionsOnTheFake())
}

function launchQueuedAlready(at: Room): void {
  expect(queueTask(at.bench.db, at.bench.clock.now().toISOString(), { queue: 'launch', cardId: CARD, generation: 'earlier' })).toBe(true)
  reduce(at.bench.db, 'pending', projectionsOnTheFake())
}

function prClosed(at: Room): void {
  at.bench.gitHub.close(PR, false)
  at.bench.tick()
}

function headUnobserved(at: Room): void {
  at.bench.db.prepare('UPDATE prs SET head = NULL WHERE pr = ?').run(PR)
}

function lastRequest(at: Room): number {
  return Number((at.bench.db.prepare('SELECT max(id) AS id FROM events WHERE type = ?').get(WINDOW_REQUEST) as { id: number }).id)
}

function ownerAnswers(at: Room, wait: string, ...comment: string[]): { kind: string, detail: string } {
  expect(runOwnerAnswer([wait, '1', ...comment], at.bench.db, at.channel, at.bench.clock.now(), () => {}, requestFromWindow.bind(null, WINDOW_REQUEST_BUS), ownerAnswerReads.bind(null, WINDOW_REQUEST_BUS))).toBe(0)
  const [outcome] = new WindowRequests(at.bench.db, at.bench.clock.now, tools(at), WINDOW_REQUEST_BUS, at.channel, () => null, process.cwd(), at.bench.gitHub.client).run()
  reduce(at.bench.db, 'pending', projectionsOnTheFake())
  return outcome!
}

function tasksOf(at: Room, queue: string): TaskRow[] {
  return at.bench.db.prepare('SELECT queue, pr, head, task_key, state FROM tasks WHERE queue = ? AND card_id = ?').all(queue, CARD) as unknown as TaskRow[]
}

function answersPlanned(at: Room): number {
  return answerCandidatesOf(at.bench.db, at.bench.clock.now().toISOString()).filter(task => task.cardId === CARD).length
}

function eventIds(at: Room, type: string): { id: number, payload: Record<string, unknown> }[] {
  return (at.bench.db.prepare('SELECT id, payload FROM events WHERE type = ? ORDER BY id').all(type) as { id: number, payload: string }[])
    .map(row => ({ id: Number(row.id), payload: JSON.parse(row.payload) as Record<string, unknown> }))
}

describe('an owner option with a node action moves the card in the same close', () => {
  it('the merge option of a round-limit wait past the limit queues the merge task and no answer task', () => {
    const at = room()
    spendReviewRounds(at.bench, PR, HEAD)
    const wait = roundLimitQuestionWait(at)

    const outcome = ownerAnswers(at, wait)

    expect(outcome.kind, outcome.detail).toBe('done')
    expect(tasksOf(at, 'merge'), outcome.detail).toEqual([expect.objectContaining({ pr: PR, head: HEAD, state: 'queued', task_key: expect.stringMatching(/:decision-[1-9]\d*$/) })])
    expect(mergeDecidedPastRoundLimit(at.bench.db, RULE_READS, at.bench.clock.now().toISOString(), PR, HEAD)).not.toBeNull()
    expect(answersPlanned(at)).toBe(0)
    expect(tasksOf(at, 'answer')).toEqual([])
  })

  it('the merge option of a merge wait queues the merge, not an answer round', () => {
    const at = room()
    const wait = mergeWait(at, 'merge')

    const outcome = ownerAnswers(at, wait)

    expect(outcome.kind, outcome.detail).toBe('done')
    expect(tasksOf(at, 'merge'), outcome.detail).toEqual([expect.objectContaining({ pr: PR, head: HEAD, state: 'queued' })])
    expect(tasksOf(at, 'answer')).toEqual([])
  })

  it('the review option queues a review task on the current PR head after a changes verdict', () => {
    const at = room()
    changesOn(at, HEAD)
    const wait = decisionWait(at, 'review')

    const outcome = ownerAnswers(at, wait)

    expect(outcome.kind, outcome.detail).toBe('done')
    expect(tasksOf(at, 'review'), outcome.detail).toEqual([expect.objectContaining({ pr: PR, head: HEAD, state: 'queued' })])
    expect(outcome.detail).toContain(`the review task on PR #${PR} at ${HEAD}`)
  })

  it('an answer that makes no move on a card with no live task raises the dead end at once', () => {
    const at = room()
    const wait = waitWithoutAQuestion(at)

    const outcome = ownerAnswers(at, wait, 'not now, I will think about it')

    expect(outcome.kind, outcome.detail).toBe('done')
    const closed = eventIds(at, OWNER_WAIT_CLOSED)
    const alarms = eventIds(at, BOARD_ALARM)
    expect(alarms, outcome.detail).toEqual([expect.objectContaining({ payload: expect.objectContaining({ reason: DEAD_END }) })])
    expect(closed).toHaveLength(1)
    expect(alarms[0]!.id).toBe(closed[0]!.id + 1)
  })

  it('the answer option of a merge wait queues the answer round carrying the decision', () => {
    const at = room()
    const wait = mergeWait(at, 'answer')

    const outcome = ownerAnswers(at, wait, 'rework the PR without the new import')

    expect(outcome.kind, outcome.detail).toBe('done')
    expect(tasksOf(at, 'answer'), outcome.detail).toEqual([expect.objectContaining({ pr: PR, head: HEAD, state: 'queued', task_key: expect.stringMatching(/:decision-[1-9]\d*$/) })])
    expect(tasksOf(at, 'merge')).toEqual([])
  })
})

describe('the launch option queues one launch task of the owner generation', () => {
  it('on a card with no session it queues the launch task named after the request', () => {
    const at = room()
    const wait = decisionWait(at, 'launch')

    const outcome = ownerAnswers(at, wait)

    const generation = `owner-${lastRequest(at)}`
    expect(outcome.kind, outcome.detail).toBe('done')
    expect(tasksOf(at, 'launch'), outcome.detail).toEqual([expect.objectContaining({ state: 'queued', task_key: expect.stringContaining(generation) })])
    expect(outcome.detail).toContain(`launch:${CARD}:${generation}`)
  })

  it('on a card whose session runs it queues no launch task', () => {
    const at = roomBeforeAnyPr()
    sessionRuns(at)
    const wait = decisionWait(at, 'launch')

    const outcome = ownerAnswers(at, wait)

    expect(outcome.kind, outcome.detail).toBe('done')
    expect(tasksOf(at, 'launch').filter(task => task.state === 'queued'), outcome.detail).toEqual([])
    expect(outcome.detail).toContain(`card #${CARD} runs the session started at event`)
  })

  it('on a card with a launch task queued already it queues no second one', () => {
    const at = room()
    launchQueuedAlready(at)
    const wait = decisionWait(at, 'launch')

    const outcome = ownerAnswers(at, wait)

    expect(outcome.kind, outcome.detail).toBe('done')
    expect(tasksOf(at, 'launch'), outcome.detail).toEqual([expect.objectContaining({ state: 'queued', task_key: expect.stringContaining('earlier') })])
    expect(outcome.detail).toContain(`card #${CARD} has a launch task queued already`)
  })
})

describe('a merge or review option on a PR that cannot take it queues nothing', () => {
  it.each(['merge', 'review'] as const)('the %s option on a closed PR queues no task', (action) => {
    const at = room()
    const wait = decisionWait(at, action)
    prClosed(at)

    const outcome = ownerAnswers(at, wait)

    expect(outcome.kind, outcome.detail).toBe('done')
    expect(tasksOf(at, action), outcome.detail).toEqual([])
    expect(outcome.detail).toContain(`PR #${PR} is closed, so no ${action} task is queued`)
  })

  it.each(['merge', 'review'] as const)('the %s option on a PR the bus never observed queues no task and raises the dead end', (action) => {
    const at = room()
    const unseen = PR + 1
    const wait = decisionWait(at, action, unseen)

    const outcome = ownerAnswers(at, wait)

    expect(outcome.kind, outcome.detail).toBe('done')
    expect(tasksOf(at, action), outcome.detail).toEqual([])
    expect(outcome.detail).toContain(`PR #${unseen} is not observed, so no ${action} task is queued`)
    expect(eventIds(at, BOARD_ALARM)).toEqual([expect.objectContaining({ payload: expect.objectContaining({ reason: DEAD_END }) })])
  })

  it.each(['merge', 'review'] as const)('the %s option on an open PR whose head the bus has not observed queues no task', (action) => {
    const at = room()
    const wait = decisionWait(at, action)
    headUnobserved(at)

    const outcome = ownerAnswers(at, wait)

    expect(outcome.kind, outcome.detail).toBe('done')
    expect(tasksOf(at, action), outcome.detail).toEqual([])
    expect(outcome.detail).toContain(`PR #${PR} is open with no observed head, so no ${action} task is queued`)
  })
})

describe('an option whose move cannot be made raises no dead end where the card still moves', () => {
  const UNSEEN = PR + 1

  it.each([
    ['a merge wait', (at: Room) => {
      const wait = mergeWait(at, 'review')
      headUnobserved(at)
      return wait
    }],
    ['a card with a queued task', (at: Room) => {
      launchQueuedAlready(at)
      return decisionWait(at, 'review', UNSEEN)
    }],
  ])('%s', (_, waitOf) => {
    const at = room()
    const wait = waitOf(at)

    const outcome = ownerAnswers(at, wait)

    expect(outcome.kind, outcome.detail).toBe('done')
    expect(outcome.detail).toContain('so no review task is queued')
    expect(eventIds(at, OWNER_WAIT_CLOSED)).toHaveLength(1)
    expect(eventIds(at, BOARD_ALARM), outcome.detail).toEqual([])
  })

  it('a card whose session runs', () => {
    const at = roomBeforeAnyPr()
    sessionRuns(at)
    const wait = decisionWait(at, 'review')

    const outcome = ownerAnswers(at, wait)

    expect(outcome.kind, outcome.detail).toBe('done')
    expect(outcome.detail).toContain('so no review task is queued')
    expect(eventIds(at, OWNER_WAIT_CLOSED)).toHaveLength(1)
    expect(eventIds(at, BOARD_ALARM), outcome.detail).toEqual([])
  })
})

describe('an owner answer closing a wait bound to no card writes a general decision', () => {
  it.each(['decision', 'command'] as const)('an owner answer closing a %s wait with no card writes the owner words as a general decision in force', (need) => {
    const at = emptyRoom()
    const wait = cardlessWait(at, need)

    const outcome = ownerAnswers(at, wait, LOCK_WORDS)

    expect(outcome.kind, outcome.detail).toBe('done')
    expect(outcome.detail).toContain(`closed ${wait}: option 1; written as a general decision`)
    expect(decisionsInForce(at)).toEqual([{ cards: [], text: expect.stringContaining(LOCK_WORDS) }])
  })

  it('a second owner answer with the same words on another cardless wait writes no duplicate decision', () => {
    const at = emptyRoom()
    expect(ownerAnswers(at, cardlessWait(at, 'decision'), LOCK_WORDS).kind).toBe('done')
    const second = cardlessWait(at, 'decision')

    const outcome = ownerAnswers(at, second, LOCK_WORDS)

    expect(outcome.kind, outcome.detail).toBe('done')
    expect(outcome.detail).toMatch(new RegExp(`closed ${second}: .*a general decision with these words is in force already as D-\\d+`))
    expect(decisionsInForce(at)).toHaveLength(1)
  })
})
