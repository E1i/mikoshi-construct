import type { GitHub as ReachGitHub } from '../../window/requests/reach.js'
import type { RequestTools } from '../../window/requests/request.js'
import type { QueuedTask } from './bus-fake.js'
import type { FakePull } from './github-fake.js'
import type { MergeBench } from './merge-bench.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WINDOW_WHO } from '../../../src/card/parking.js'
import { withDecidedContinuations } from '../../core/card-decisions.js'
import { cardsNobodyHoldsOn } from '../../core/cards-nobody-holds.js'
import { BOARD_ALARM, CARD_ADMITTED, REVIEW_RECORDED, WINDOW_REQUEST } from '../../core/events.js'
import { mergedCards, all as pullRequests, ofCard as pullsOfCard } from '../../core/pr-readings.js'
import { Rejection } from '../../core/stored-event.js'
import { answerActionOf } from '../../nodes/answer/answer-action.js'
import { answerCandidates } from '../../nodes/answer/answer-candidates.js'
import { relaunchesOnItsAnswer } from '../../nodes/answer/answered-stop-route.js'
import { mergeCandidates } from '../../nodes/merge/merge-candidates.js'
import { updateCandidates } from '../../nodes/update/update-candidates.js'
import { decisionsInForceAt } from '../../policy/shards.js'
import { DEAD_END_ACTOR, DeadEnds, UNMEASURED_ROUND_MINUTES } from '../../supervisor/dead-ends.js'
import { RequestContext } from '../../window/requests/context.js'
import { requeue } from '../../window/requests/requeue.js'
import { actionOfKey, answerPartsOnFakeStore, busOnFakeStore, deadEndEventsOnFakeStore, keyOf, openOwnerWaitOnFakeStore, windowRequestBusOnFakeStore } from './bus-fake.js'
import { sha } from './github-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, cardTransitionsOnTheFake, LAUNCH_BUS, liveBench, taskState } from './merge-bench.js'
import { RULES } from './merge-detection.js'
import { detectUpdate, UPDATE } from './update-detection.js'

const ANSWER = answerPartsOnFakeStore(Rejection, { cardsOf: cardBusOnTheFake, rules: RULES, continued: withDecidedContinuations, pullsOfCard, windowWho: WINDOW_WHO })
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const DEAD_END_PRODUCT = { cardsOf: cardBusOnTheFake, holdsOf: cardBusOnTheFake, mergedCards, decisionsAt: decisionsInForceAt, openOwnerWait: openOwnerWaitOnFakeStore(Rejection), nobodyHolds: (db: DatabaseSync, heldElsewhere: readonly string[], ignoredActor: string) => cardsNobodyHoldsOn(cardBusOnTheFake(db), heldElsewhere, ignoredActor) }
const { appendEvent, completeTask, leaseNext, queueTaskWithin, unmergedDependenciesOf } = busOnFakeStore(DatabaseSync, Rejection)

const DEPENDENCY_PR = 1962
const DEPENDENCY = DEPENDENCY_PR + 100
const PR = 1673
const CARD = PR + 100
const HEAD = sha('a')

const benches: MergeBench[] = []

afterEach(() => {
  for (const made of benches.splice(0))
    made.close()
  vi.restoreAllMocks()
})

function now(bench: MergeBench): string {
  return bench.clock.now().toISOString()
}

function aDependentPrOnAnOpenDependency(pull: Partial<FakePull>): MergeBench {
  const bench = liveBench()
  benches.push(bench)
  vi.spyOn(console, 'log').mockImplementation(() => {})
  bench.gitHub.open({ number: DEPENDENCY_PR, head: sha('b') })
  bench.gitHub.open({ number: PR, head: HEAD, ...pull })
  appendEvent(bench.db, { ts: now(bench), type: CARD_ADMITTED, actor: 'policy', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${CARD}:admission-1`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [DEPENDENCY], admission: 'admission-1' }, legacy: false })
  bench.tick()
  bench.tick()
  detectUpdate(bench)
  return bench
}

const OF_THE_BUS = {
  answer: (db: DatabaseSync, ts: string) => answerCandidates(db, ts, ANSWER),
  merge: (db: DatabaseSync, ts: string) => mergeCandidates(db, ts, RULES),
  update: (db: DatabaseSync, ts: string) => updateCandidates(db, ts, UPDATE),
}

function tasksOfTheDependent(bench: MergeBench, candidates: (db: DatabaseSync, ts: string) => QueuedTask[]): { pr: number | null | undefined, head: string | undefined }[] {
  return candidates(bench.db, now(bench)).filter(task => task.cardId === CARD).map(task => ({ pr: task.pr, head: task.head }))
}

describe('an unmerged dependency holds the merge and the update, never the answer to the PR\'s own red CI', () => {
  it('a red-CI PR whose dependency is not merged gets an answer task on its head', () => {
    const bench = aDependentPrOnAnOpenDependency({ mergeable_state: 'blocked', required: 'failure' })

    expect(unmergedDependenciesOf(bench.db, mergedCards(bench.db), CARD)).toEqual([DEPENDENCY])
    expect(tasksOfTheDependent(bench, OF_THE_BUS.answer)).toEqual([{ pr: PR, head: HEAD }])
    expect(tasksOfTheDependent(bench, OF_THE_BUS.merge)).toEqual([])
    expect(tasksOfTheDependent(bench, OF_THE_BUS.update)).toEqual([])
  })

  it('a green-CI PR whose dependency is not merged still gets no answer task', () => {
    const bench = aDependentPrOnAnOpenDependency({ mergeable_state: 'clean', review: 'success', required: 'success' })

    expect(unmergedDependenciesOf(bench.db, mergedCards(bench.db), CARD)).toEqual([DEPENDENCY])
    expect(tasksOfTheDependent(bench, OF_THE_BUS.answer)).toEqual([])
    expect(tasksOfTheDependent(bench, OF_THE_BUS.merge)).toEqual([])
    expect(tasksOfTheDependent(bench, OF_THE_BUS.update)).toEqual([])
  })
})

const VERDICT_PR = 2198
const VERDICT_CARD = VERDICT_PR + 100
const VERDICT_HEAD = sha('c')
const PAST_THE_ROUND_MS = (UNMEASURED_ROUND_MINUTES * 3) * 60_000

function bench(): MergeBench {
  const made = liveBench()
  benches.push(made)
  return made
}

function ts(made: MergeBench): string {
  return made.clock.now().toISOString()
}

function queued(made: MergeBench, task: QueuedTask): string {
  queueTaskWithin(made.db, ts(made), task)
  expect(taskState(made.db, keyOf(task)).state).toBe('queued')
  return keyOf(task)
}

function ranToTheEnd(made: MergeBench, task: QueuedTask): string {
  queued(made, task)
  const lease = leaseNext(made.db, pullRequests(made.db), ts(made), task.queue, `worker:${task.queue}:worker-1`)
  expect(lease?.taskKey).toBe(keyOf(task))
  completeTask(made.db, cardTransitionsOnTheFake(), ts(made), lease!, [])
  return keyOf(task)
}

function answersOf(made: MergeBench): QueuedTask[] {
  return answerCandidates(made.db, ts(made), ANSWER).filter(task => task.pr === VERDICT_PR)
}

function keysOf(made: MergeBench): string[] {
  return [...new Set(answersOf(made).map(keyOf))]
}

function aRedHeadAnsweredWithNothingLeft(made: MergeBench): string {
  made.gitHub.open({ number: VERDICT_PR, head: VERDICT_HEAD, required: 'failure', failed: ['lint'], files: ['scripts/a.ts'] })
  made.tick()
  const [answer] = answersOf(made)
  expect(answer).toMatchObject({ queue: 'answer', pr: VERDICT_PR, head: VERDICT_HEAD })
  return ranToTheEnd(made, answer!)
}

function aChangesVerdictOnTheHead(made: MergeBench, session: string): number {
  appendEvent(made.db, { ts: ts(made), type: REVIEW_RECORDED, actor: `worker:review:${session}`, cardId: VERDICT_CARD, pr: VERDICT_PR, head: VERDICT_HEAD, dedupeKey: `${REVIEW_RECORDED}:${session}`, payload: { head: VERDICT_HEAD, verdict: 'changes', reviewer_session: session, findings: [] }, legacy: false })
  const id = Number((made.db.prepare('SELECT max(id) AS id FROM events').get() as { id: number }).id)
  made.gitHub.pulls.get(VERDICT_PR)!.review = 'failure'
  made.tick()
  return id
}

function requestContext(db: DatabaseSync, at: Date): RequestContext {
  const tools = { causeHolds: () => null } as unknown as RequestTools
  return new RequestContext(db, () => at, tools, 'owner', () => null, 'repository', {} as ReachGitHub, WINDOW_REQUEST_BUS)
}

function alarmKeysOf(db: DatabaseSync): unknown[] {
  return (db.prepare(`SELECT json_extract(payload, '$.task_key') AS key FROM events WHERE type = '${BOARD_ALARM}' AND card_id = ? AND actor = '${DEAD_END_ACTOR}'`).all(VERDICT_CARD) as { key: unknown }[]).map(row => row.key)
}

function windowRequest(db: DatabaseSync, at: Date, key: string): number {
  appendEvent(db, { ts: at.toISOString(), type: WINDOW_REQUEST, actor: 'owner', cardId: null, pr: null, head: null, dedupeKey: `fixture:requeue:${key}`, payload: { kind: 'requeue', task_key: key }, legacy: false })
  return Number((db.prepare('SELECT max(id) AS id FROM events').get() as { id: number }).id)
}

describe('case #2526: an answer to a changes verdict carries the verdict it answers', () => {
  it('an answer left nothing on head H, then a changes verdict on H: an answer task for that verdict is queued', () => {
    const made = bench()
    const earlier = aRedHeadAnsweredWithNothingLeft(made)
    const verdict = aChangesVerdictOnTheHead(made, 'session-1')
    const answers = answersOf(made)
    expect(keysOf(made)).toHaveLength(1)
    const key = keyOf(answers[0]!)
    expect(actionOfKey('answer', key)).toBe(answerActionOf(verdict))
    expect(key).toMatch(new RegExp(`:act-verdict-${verdict}$`))
    expect(key).not.toBe(earlier)
    expect(taskState(made.db, earlier).state).toBe('completed')
    expect(queued(made, answers[0]!)).toBe(key)
  })

  it('a second changes verdict on the same head derives a key of its own, and the same verdict derives the same key again', () => {
    const made = bench()
    aRedHeadAnsweredWithNothingLeft(made)
    aChangesVerdictOnTheHead(made, 'session-1')
    const first = ranToTheEnd(made, answersOf(made)[0]!)
    expect(keysOf(made)).toEqual([first])
    const second = aChangesVerdictOnTheHead(made, 'session-2')
    expect(keysOf(made)).toEqual([expect.stringMatching(new RegExp(`:act-verdict-${second}$`))])
  })

  it('the dead-end alarm on a changes card with no live task names the answer key, not a later task of another queue, and a window requeue accepts it', () => {
    const made = bench()
    aRedHeadAnsweredWithNothingLeft(made)
    aChangesVerdictOnTheHead(made, 'session-1')
    const answer = ranToTheEnd(made, answersOf(made)[0]!)
    const other = ranToTheEnd(made, { queue: 'witness', cardId: VERDICT_CARD, pr: VERDICT_PR, head: VERDICT_HEAD })
    made.db.prepare('INSERT OR REPLACE INTO cards (card_id, state, pr, event_id) VALUES (?, ?, ?, (SELECT max(id) FROM events))').run(VERDICT_CARD, 'in_review', VERDICT_PR)
    const at = new Date(made.clock.now().getTime() + PAST_THE_ROUND_MS)
    const lines = new DeadEnds(made.db, () => at, { selecting: () => ['answer'], events: deadEndEventsOnFakeStore(Rejection, made.db, DEAD_END_PRODUCT), relaunchesOnItsAnswer }).step()
    expect(lines).toHaveLength(1)
    expect(alarmKeysOf(made.db)).toEqual([answer])
    expect(answer).not.toBe(other)
    const outcome = requeue(requestContext(made.db, at), windowRequest(made.db, at, answer), { task_key: answer })
    expect(outcome).toMatchObject({ done: true })
    expect(taskState(made.db, answer).state).toBe('queued')
  })
})
