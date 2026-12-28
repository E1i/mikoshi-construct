import type { UpdateExecutor } from '../../nodes/update/update-executor.js'
import type { GitHub } from '../../ports/github.js'
import type { GitHub as ReachGitHub } from '../../window/requests/reach.js'
import type { RequestTools } from '../../window/requests/request.js'
import type { QueuedTask } from './bus-fake.js'
import type { FakeRun } from './github-fake.js'
import type { MergeBench } from './merge-bench.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { blocksJsonOfLine } from '../../../src/card/grammar.js'
import { ABANDONED_TITLE } from '../../../src/ci-state.js'
import { registerCardFunctions } from '../../core/card/card-functions.js'
import { CARD_BLOCKS, ownerQuestionAnsweredOn } from '../../core/decisions/inbox.js'
import { BOARD_ALARM, CI_RERUN_REQUESTED, PR_OBSERVED, TASK_COMPLETED, TASK_RELEASED, WINDOW_REQUEST } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { cardsNobodyHoldsOn } from '../../core/pr/cards-nobody-holds.js'
import { mergedCards, all as pullRequests, ofCard as pullsOfCard } from '../../core/pr/pr-readings.js'
import { roundRepositoryOf } from '../../core/repositories/round-repository.js'
import { TICK_MS } from '../../core/session/cadence.js'
import { relaunchesOnItsAnswer } from '../../nodes/answer/answered-stop-route.js'
import { CI_RERUN_ACTION } from '../../nodes/update/update-action.js'
import { RUN_RECHECK_MS } from '../../nodes/update/update-executor.js'
import { cardDecisionCommand } from '../../policy/shards.js'
import { RUN_NOT_ENDED } from '../../ports/ci-reading.js'
import { DEAD_END_ACTOR, DeadEnds, UNMEASURED_ROUND_MINUTES } from '../../supervisor/dead-ends.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { ReleaseLoops, RELEASES_IN_A_ROW } from '../../window/release-loop.js'
import { requeue } from '../../window/requests/requeue.js'
import { answerCandidatesOf } from './answer-detection.js'
import { busOnFakeStore, composeBusOnFakeStore, deadEndEventsOnFakeStore, keyOf, openOwnerWaitOnFakeStore, registerFakeQueueFunctions, windowRequestBusOnFakeStore } from './bus-fake.js'
import { Clock, FakeGitHub, sha } from './github-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, cardTransitionsOnTheFake, LAUNCH_BUS, liveBench, mainMovesPastEveryPr, projectionsOnTheFake, taskState } from './merge-bench.js'
import { benchNetWatch } from './net-watch-bench.js'
import { decisionsInForceAt } from './rules-on.js'
import { updateCandidatesOf, updateExecutorOf } from './update-detection.js'
import { RequestContext } from './window-requests-on.js'

const { appendEvent, completeTask, leaseNext, openBus, queueTaskWithin, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const DEAD_END_PRODUCT = { roundsOf: roundRepositoryOf, cardsOf: cardBusOnTheFake, holdsOf: cardBusOnTheFake, mergedCards, decisionsAt: decisionsInForceAt, openOwnerWait: openOwnerWaitOnFakeStore(Rejection), nobodyHolds: (db: DatabaseSync, heldElsewhere: readonly string[], ignoredActor: string) => cardsNobodyHoldsOn(cardBusOnTheFake(db), heldElsewhere, ignoredActor) }
const composeBus = composeBusOnFakeStore({
  cardFunctions: (db) => {
    registerCardFunctions(db, CARD_BLOCKS, blocksJsonOfLine)
    registerFakeQueueFunctions(Rejection, db, mergedCards)
  },
  questionAnswered: (db, stop) => ownerQuestionAnsweredOn(cardBusOnTheFake(db), stop, cardId => pullsOfCard(db, cardId).filter(row => row.state === 'merged').map(row => row.event_id)),
})

const CANCELLED_RUN = 4242
const FAILED_RUN = 4343
const REQUIRED_RUN_ID = 9000

interface CancelBench {
  db: DatabaseSync
  gitHub: FakeGitHub
  clock: Clock
  cancelled: Set<string>
  abandoned: Set<string>
  tick: () => void
  answers: (pr: number) => QueuedTask[]
  updates: (pr: number) => QueuedTask[]
  rerunEvents: (pr: number) => { head: string, payload: Record<string, unknown> }[]
  updateOnce: (pr: number) => ReturnType<UpdateExecutor['update']> | null
  close: () => void
}

function cancelBench(): CancelBench {
  const root = mkdtempSync(path.join(tmpdir(), 'bus-cancel-'))
  const db = composeBus(openBus(path.join(root, 'bus.db')))
  const gitHub = new FakeGitHub()
  const clock = new Clock()
  const cancelled = new Set<string>()
  const abandoned = new Set<string>()
  const titles = new Map<number, string>()
  const client: GitHub = (endpoint) => {
    const annotations = /^repos\/\{owner\}\/\{repo\}\/check-runs\/(\d+)\/annotations$/.exec(endpoint)
    if (annotations !== null)
      return { status: 200, headers: {}, body: [{ title: titles.get(Number(annotations[1])) ?? null, message: 'Process completed with exit code 1.' }] }
    const response = gitHub.client(endpoint)
    if (!endpoint.includes('/check-runs'))
      return response
    const head = /\/commits\/([0-9a-f]{40})\/check-runs/.exec(endpoint)?.[1] ?? ''
    const body = response.body as { check_runs: { name: string, conclusion: string | null }[] }
    return { ...response, body: { check_runs: body.check_runs.map((check) => {
      if (check.name !== gitHub.checkName || check.conclusion !== 'failure')
        return cancelled.has(check.name) ? { ...check, conclusion: 'cancelled' } : check
      const id = REQUIRED_RUN_ID + titles.size
      titles.set(id, abandoned.has(head) ? ABANDONED_TITLE : 'CI / required is red')
      return { ...check, id, output: { annotations_count: 1, annotations_url: `https://api.github.com/repos/{owner}/{repo}/check-runs/${id}/annotations` } }
    }) } }
  }
  const netWatch = benchNetWatch(db, client, clock.now)
  const executor = updateExecutorOf({ cards: cardTransitionsOnTheFake(), silentMs: SILENT_MS, db, gitHub: client, put: gitHub.put, post: gitHub.post, publish: gitHub.publish, clock: clock.now, settle: () => {} })
  const ts = (): string => clock.now().toISOString()
  const tick = (): void => {
    netWatch.poll()
    reduce(db, 'pending', projectionsOnTheFake())
    clock.advance(TICK_MS)
  }
  tick()
  return {
    db,
    gitHub,
    clock,
    cancelled,
    abandoned,
    tick,
    answers: pr => answerCandidatesOf(db, ts()).filter(task => task.pr === pr),
    updates: pr => updateCandidatesOf(db, ts()).filter(task => task.pr === pr),
    rerunEvents: pr => (db.prepare(`SELECT head, payload FROM events WHERE type = ? AND pr = ? ORDER BY id`).all(CI_RERUN_REQUESTED, pr) as { head: string, payload: string }[]).map(row => ({ head: row.head, payload: JSON.parse(row.payload) as Record<string, unknown> })),
    updateOnce: (pr) => {
      for (const task of updateCandidatesOf(db, ts()).filter(each => each.pr === pr))
        queueTaskWithin(db, ts(), task)
      const lease = leaseNext(db, pullRequests(db), ts(), 'update', 'worker:update:worker-1')
      return lease === null ? null : executor.update(lease)
    },
    close: () => {
      db.close()
      rmSync(root, { recursive: true, force: true })
    },
  }
}

const failedRun = (): FakeRun => ({ id: FAILED_RUN, run_attempt: 1, status: 'completed', conclusion: 'failure' })

const cancelledRun = (): FakeRun => ({ id: CANCELLED_RUN, run_attempt: 1, status: 'completed', conclusion: 'cancelled' })

function observedPayloads(db: DatabaseSync, pr: number): Record<string, unknown>[] {
  return (db.prepare(`SELECT payload FROM events WHERE type = ? AND pr = ? ORDER BY id`).all(PR_OBSERVED, pr) as { payload: string }[]).map(row => JSON.parse(row.payload) as Record<string, unknown>)
}

describe('a red head only from a cancelled check', () => {
  it('a head red only from a cancelled check enqueues no answer and requests one re-run', () => {
    const bench = cancelBench()
    bench.cancelled.add('vitest (1/2)')
    bench.gitHub.open({ number: 1200, required: 'failure', failed: ['vitest (1/2)'], runs: [cancelledRun()] })
    bench.tick()

    expect(observedPayloads(bench.db, 1200).at(-1)).toMatchObject({ ci: 'red', failed_checks: ['vitest (1/2)'], cancelled_checks: ['vitest (1/2)'] })
    expect(bench.answers(1200)).toEqual([])
    expect(bench.updates(1200)).toEqual([expect.objectContaining({ queue: 'update', pr: 1200, head: sha('a'), action: CI_RERUN_ACTION })])

    expect(bench.updateOnce(1200)).toMatchObject({ kind: 'rerun', requested: true })
    expect(bench.gitHub.reruns).toEqual([CANCELLED_RUN])
    expect(bench.rerunEvents(1200)).toEqual([{ head: sha('a'), payload: expect.objectContaining({ requested: true, runs: [CANCELLED_RUN] }) }])
    expect(bench.updates(1200)).toEqual([])
    bench.close()
  })

  it('a head with a failed check beside a cancelled one, and a red head with no failed check named, still enqueue an answer', () => {
    const bench = cancelBench()
    bench.cancelled.add('vitest (1/2)')
    bench.gitHub.open({ number: 1201, head: sha('b'), required: 'failure', failed: ['lint', 'vitest (1/2)'], runs: [cancelledRun()] })
    bench.gitHub.open({ number: 1202, head: sha('c'), required: 'failure', failed: [] })
    bench.tick()

    expect(observedPayloads(bench.db, 1201).at(-1)).toMatchObject({ failed_checks: ['lint', 'vitest (1/2)'], cancelled_checks: ['vitest (1/2)'] })
    expect(observedPayloads(bench.db, 1202).at(-1)).not.toHaveProperty('cancelled_checks')
    expect(bench.answers(1201)).toEqual([expect.objectContaining({ queue: 'answer', pr: 1201, head: sha('b') })])
    expect(bench.answers(1202)).toEqual([expect.objectContaining({ queue: 'answer', pr: 1202, head: sha('c') })])
    expect(bench.updates(1201)).toEqual([])
    expect(bench.updates(1202)).toEqual([])
    bench.close()
  })

  it('a head cancelled-only again after its one re-run enqueues an answer and requests no second re-run', () => {
    const bench = cancelBench()
    bench.cancelled.add('vitest (1/2)')
    bench.gitHub.open({ number: 1203, required: 'failure', failed: ['vitest (1/2)'], runs: [cancelledRun()] })
    bench.tick()
    expect(bench.updateOnce(1203)).toMatchObject({ kind: 'rerun', requested: true })

    bench.gitHub.pulls.get(1203)!.required = 'pending'
    bench.tick()
    bench.gitHub.pulls.get(1203)!.required = 'failure'
    bench.gitHub.pulls.get(1203)!.runs = [{ ...cancelledRun(), run_attempt: 2 }]
    bench.tick()

    expect(observedPayloads(bench.db, 1203).at(-1)).toMatchObject({ ci: 'red', cancelled_checks: ['vitest (1/2)'] })
    expect(bench.answers(1203)).toEqual([expect.objectContaining({ queue: 'answer', pr: 1203, head: sha('a') })])
    expect(bench.updates(1203)).toEqual([])
    expect(bench.updateOnce(1203)).toBeNull()
    expect(bench.gitHub.reruns).toEqual([CANCELLED_RUN])
    expect(bench.rerunEvents(1203)).toHaveLength(1)
    bench.close()
  })

  it('a re-run GitHub refuses is recorded once and the head goes to the answer path', () => {
    const bench = cancelBench()
    bench.cancelled.add('vitest (1/2)')
    bench.gitHub.rerunStatus = 403
    bench.gitHub.open({ number: 1204, required: 'failure', failed: ['vitest (1/2)'], runs: [cancelledRun()] })
    bench.tick()

    expect(bench.updateOnce(1204)).toMatchObject({ kind: 'rerun', requested: false })
    expect(bench.rerunEvents(1204)).toEqual([{ head: sha('a'), payload: expect.objectContaining({ requested: false, runs: [CANCELLED_RUN] }) }])
    expect(bench.answers(1204)).toEqual([expect.objectContaining({ queue: 'answer', pr: 1204 })])
    expect(bench.updates(1204)).toEqual([])
    bench.close()
  })

  it('a check cancelled while its run still goes on waits for the end of the run, gets its one re-run then, and enqueues no answer', () => {
    const bench = cancelBench()
    bench.cancelled.add('vitest (1/2)')
    bench.gitHub.open({ number: 1206, required: 'failure', failed: ['vitest (1/2)'], runs: [{ ...cancelledRun(), status: 'in_progress', conclusion: null }] })
    bench.gitHub.open({ number: 1207, head: sha('b'), required: 'failure', failed: ['vitest (1/2)'], runs: [{ ...cancelledRun(), id: CANCELLED_RUN + 1 }] })
    bench.tick()
    const loops = new ReleaseLoops({ released: TASK_RELEASED, completed: TASK_COMPLETED, fieldsOf: payload => JSON.parse(payload) as Record<string, unknown> })

    for (let wait = 0; wait <= RELEASES_IN_A_ROW; wait += 1) {
      expect(bench.updateOnce(1206)).toMatchObject({ kind: 'waiting', reason: RUN_NOT_ENDED })
      expect(bench.rerunEvents(1206)).toEqual([])
      expect(bench.answers(1206)).toEqual([])
      expect(bench.gitHub.reruns).toEqual(wait === 0 ? [] : [CANCELLED_RUN + 1])
      expect(bench.updateOnce(1207)).toEqual(wait === 0 ? expect.objectContaining({ kind: 'rerun', requested: true }) : null)
      bench.clock.advance(RUN_RECHECK_MS)
      bench.tick()
    }
    const released = bench.db.prepare('SELECT id, type, card_id AS cardId, payload FROM events WHERE type = ? ORDER BY id').all(TASK_RELEASED) as unknown as Parameters<ReleaseLoops['wakes']>[0][]
    expect(released).toHaveLength(RELEASES_IN_A_ROW + 1)
    expect(released.filter(event => loops.wakes(event))).toEqual([])

    bench.gitHub.pulls.get(1206)!.runs = [cancelledRun()]
    expect(bench.updateOnce(1206)).toMatchObject({ kind: 'rerun', requested: true })
    expect(bench.gitHub.reruns).toEqual([CANCELLED_RUN + 1, CANCELLED_RUN])
    expect(bench.rerunEvents(1206)).toEqual([{ head: sha('a'), payload: expect.objectContaining({ requested: true, runs: [CANCELLED_RUN] }) }])
    bench.gitHub.pulls.get(1206)!.required = 'pending'
    bench.tick()
    expect(bench.answers(1206)).toEqual([])
    expect(bench.updates(1206)).toEqual([])
    bench.close()
  })

  it('a head whose every run completed and none cancelled or failed still spends its re-run on a refusal', () => {
    const bench = cancelBench()
    bench.cancelled.add('vitest (1/2)')
    bench.gitHub.open({ number: 1208, required: 'failure', failed: ['vitest (1/2)'], runs: [{ ...failedRun(), conclusion: 'success' }] })
    bench.tick()

    expect(bench.updateOnce(1208)).toMatchObject({ kind: 'rerun', requested: false })
    expect(bench.rerunEvents(1208)).toEqual([{ head: sha('a'), payload: expect.objectContaining({ requested: false, runs: [] }) }])
    expect(bench.answers(1208)).toEqual([expect.objectContaining({ queue: 'answer', pr: 1208 })])
    bench.close()
  })

  it('a new head red only from a cancelled check gets its own one re-run', () => {
    const bench = cancelBench()
    bench.cancelled.add('vitest (1/2)')
    bench.gitHub.open({ number: 1205, required: 'failure', failed: ['vitest (1/2)'], runs: [cancelledRun()] })
    bench.tick()
    expect(bench.updateOnce(1205)).toMatchObject({ kind: 'rerun', requested: true })

    bench.gitHub.pulls.get(1205)!.head = sha('e')
    bench.gitHub.pulls.get(1205)!.runs = [{ ...cancelledRun(), id: CANCELLED_RUN + 1 }]
    bench.tick()

    expect(bench.answers(1205)).toEqual([])
    expect(bench.updateOnce(1205)).toMatchObject({ kind: 'rerun', requested: true })
    expect(bench.gitHub.reruns).toEqual([CANCELLED_RUN, CANCELLED_RUN + 1])
    expect(bench.rerunEvents(1205).map(event => event.head)).toEqual([sha('a'), sha('e')])
    bench.close()
  })
})

describe('a red head only from needs GitHub abandoned', () => {
  it('abandoned: a required red only from abandoned needs gets one rerun and enqueues no answer', () => {
    const bench = cancelBench()
    bench.abandoned.add(sha('a'))
    bench.gitHub.open({ number: 1493, required: 'failure', failed: [], runs: [failedRun()] })
    bench.tick()

    expect(observedPayloads(bench.db, 1493).at(-1)).toMatchObject({ ci: 'red', failed_checks: ['required'], cancelled_checks: ['required'] })
    expect(bench.answers(1493)).toEqual([])
    expect(bench.updates(1493)).toEqual([expect.objectContaining({ queue: 'update', pr: 1493, head: sha('a'), action: CI_RERUN_ACTION })])
    expect(bench.updateOnce(1493)).toMatchObject({ kind: 'rerun', requested: true })
    expect(bench.gitHub.reruns).toEqual([FAILED_RUN])
    expect(bench.updates(1493)).toEqual([])
    bench.close()
  })

  it('abandoned: a required red beside a job that ran and failed, or with no abandoned annotation, still enqueues an answer', () => {
    const bench = cancelBench()
    bench.abandoned.add(sha('b'))
    bench.gitHub.open({ number: 1494, head: sha('b'), required: 'failure', failed: ['lint'], runs: [failedRun()] })
    bench.gitHub.open({ number: 1495, head: sha('c'), required: 'failure', failed: [], runs: [failedRun()] })
    bench.tick()

    expect(observedPayloads(bench.db, 1494).at(-1)).not.toHaveProperty('cancelled_checks')
    expect(observedPayloads(bench.db, 1495).at(-1)).not.toHaveProperty('cancelled_checks')
    expect(bench.answers(1494)).toEqual([expect.objectContaining({ queue: 'answer', pr: 1494 })])
    expect(bench.answers(1495)).toEqual([expect.objectContaining({ queue: 'answer', pr: 1495 })])
    expect(bench.updates(1494)).toEqual([])
    expect(bench.updates(1495)).toEqual([])
    bench.close()
  })
})

const PR = 2209
const BESIDE = 2207
const CARD = PR + 100
const HEAD = sha('e')
const PAST_THE_ROUND_MS = (UNMEASURED_ROUND_MINUTES * 3) * 60_000

const benches: MergeBench[] = []

afterEach(() => {
  for (const made of benches.splice(0))
    made.close()
})

function bench(): MergeBench {
  const made = liveBench()
  benches.push(made)
  return made
}

function ts(made: MergeBench): string {
  return made.clock.now().toISOString()
}

function ranToTheEnd(made: MergeBench, task: QueuedTask): string {
  expect(queueTaskWithin(made.db, ts(made), task)).toBe(true)
  const lease = leaseNext(made.db, pullRequests(made.db), ts(made), task.queue, `worker:${task.queue}:worker-1`)
  expect(lease?.taskKey).toBe(keyOf(task))
  completeTask(made.db, cardTransitionsOnTheFake(), ts(made), lease!, [])
  return keyOf(task)
}

function updatesOf(made: MergeBench): QueuedTask[] {
  return updateCandidatesOf(made.db, ts(made)).filter(task => task.pr === PR)
}

function twoPullsOfOneGroupOnHead(made: MergeBench): void {
  made.gitHub.open({ number: PR, head: HEAD, review: 'success', files: ['scripts/a.ts'] })
  made.gitHub.open({ number: BESIDE, head: sha('f'), review: 'success', files: ['scripts/a.ts'] })
  made.tick()
}

function theNeighbourMergesAndMainMovesOn(made: MergeBench): void {
  mainMovesPastEveryPr(made)
  made.gitHub.close(BESIDE, true)
  made.tick()
}

function aCiRerunSpentOnTheHead(made: MergeBench): string {
  return ranToTheEnd(made, { queue: 'update', cardId: CARD, pr: PR, head: HEAD, action: CI_RERUN_ACTION })
}

function requestContext(db: DatabaseSync, at: Date): RequestContext {
  const tools = { causeHolds: () => null } as unknown as RequestTools
  return new RequestContext(db, () => at, tools, 'owner', () => null, 'repository', {} as ReachGitHub, WINDOW_REQUEST_BUS)
}

function alarmKeysOf(db: DatabaseSync): unknown[] {
  return (db.prepare(`SELECT json_extract(payload, '$.task_key') AS key FROM events WHERE type = '${BOARD_ALARM}' AND card_id = ? AND actor = '${DEAD_END_ACTOR}'`).all(CARD) as { key: unknown }[]).map(row => row.key)
}

function windowRequest(db: DatabaseSync, at: Date, key: string): number {
  appendEvent(db, { ts: at.toISOString(), type: WINDOW_REQUEST, actor: 'owner', cardId: null, pr: null, head: null, dedupeKey: `fixture:requeue:${key}`, payload: { kind: 'requeue', task_key: key }, legacy: false })
  return Number((db.prepare('SELECT max(id) AS id FROM events').get() as { id: number }).id)
}

describe('case #2209: a CI rerun and the needs-update update on one head derive different keys', () => {
  it('a CI rerun task carries its action in its key, so it never takes the key of the update', () => {
    const plain = keyOf({ queue: 'update', cardId: CARD, pr: PR, head: HEAD })
    expect(keyOf({ queue: 'update', cardId: CARD, pr: PR, head: HEAD, action: CI_RERUN_ACTION })).toBe(`${plain}:act-${CI_RERUN_ACTION}`)
    expect(() => keyOf({ queue: 'merge', cardId: CARD, pr: PR, head: HEAD, action: CI_RERUN_ACTION })).toThrow(/only an answer or an update task carries the action/)
    expect(() => keyOf({ queue: 'update', cardId: CARD, pr: PR, head: HEAD, action: 'Not:a-word' })).toThrow(/a lowercase word/)
  })

  it('a CI rerun completed on head H, then the PR needs an update on H: an update task is queued under its own key', () => {
    const made = bench()
    twoPullsOfOneGroupOnHead(made)
    const rerun = aCiRerunSpentOnTheHead(made)
    theNeighbourMergesAndMainMovesOn(made)
    const [update] = updatesOf(made)
    expect(update).toMatchObject({ queue: 'update', pr: PR, head: HEAD })
    expect(keyOf(update!)).not.toBe(rerun)
    expect(queueTaskWithin(made.db, ts(made), update!)).toBe(true)
    expect(taskState(made.db, keyOf(update!)).state).toBe('queued')
    expect(taskState(made.db, rerun).state).toBe('completed')
  })

  it('the dead-end alarm for that PR names the update key, not the rerun or a later task of another queue, and a window requeue accepts it', () => {
    const made = bench()
    twoPullsOfOneGroupOnHead(made)
    aCiRerunSpentOnTheHead(made)
    theNeighbourMergesAndMainMovesOn(made)
    const update = ranToTheEnd(made, updatesOf(made)[0]!)
    const other = ranToTheEnd(made, { queue: 'witness', cardId: CARD, pr: PR, head: HEAD })
    made.db.prepare('INSERT OR REPLACE INTO cards (card_id, state, pr, event_id) VALUES (?, ?, ?, (SELECT max(id) FROM events))').run(CARD, 'in_review', PR)
    const at = new Date(made.clock.now().getTime() + PAST_THE_ROUND_MS)
    const lines = new DeadEnds(() => at, { decisionCommandOf: cardDecisionCommand, selecting: () => ['update'], events: deadEndEventsOnFakeStore(Rejection, made.db, DEAD_END_PRODUCT), relaunchesOnItsAnswer }).step()
    expect(lines).toHaveLength(1)
    expect(alarmKeysOf(made.db)).toEqual([update])
    expect(update).not.toBe(other)
    const outcome = requeue(requestContext(made.db, at), windowRequest(made.db, at, update), { task_key: update })
    expect(outcome).toMatchObject({ done: true })
    expect(taskState(made.db, update).state).toBe('queued')
  })
})
