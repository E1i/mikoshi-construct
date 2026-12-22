import type { NodeCandidates } from '../../ci/card-automaton.js'
import type { BusQueueSource } from '../../core/bus-contract.js'
import type { GitHubPost } from '../../core/pr-status.js'
import type { MergeTechnicalReason } from '../../nodes/merge/merge-executor.js'
import type { AuthorityRule } from '../../policy/policy.js'
import type { GitHub } from '../../ports/github.js'
import type { Poll } from '../../ports/netwatch.js'
import type { DeadEndEvents } from '../../supervisor/dead-ends.js'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { registerCardFunctions } from '../../../src/card/grammar.js'
import { WINDOW_WHO } from '../../../src/card/parking.js'
import { witnessesOf } from '../../../src/card/witness-fields.js'
import { readAttachRecord } from '../../../src/commands/attach/record.js'
import { selectingNodes } from '../../ci/card-automaton.js'
import { boardProjection } from '../../cli/board-page.js'
import { TICK_MS } from '../../core/cadence.js'
import { backfillPendingSliceParents } from '../../core/card-bodies.js'
import { reviewsTheCardDecisionReopens, withDecidedContinuations } from '../../core/card-decisions.js'
import { cardsNobodyHoldsOn } from '../../core/cards-nobody-holds.js'
import { CARD_DEFERRED, CARD_MOVED, COMMAND_EXECUTED, PR_STATUS_REFUSED, PR_STATUS_SET } from '../../core/events.js'
import { HANDOFF_DIR_VARIABLE } from '../../core/handoff-dir.js'
import { CARD_BLOCKS, OWNER, ownerQuestionAnsweredOn } from '../../core/inbox.js'
import * as prs from '../../core/pr-readings.js'
import { PREFIX, setStepStatuses, STATUS_BATCH, STATUS_CONTEXT, STATUS_OFF_FILE } from '../../core/pr-status.js'
import { Rejection } from '../../core/stored-event.js'
import { answerSource } from '../../nodes/answer/answer-candidates.js'
import { relaunchesOnItsAnswer } from '../../nodes/answer/answered-stop-route.js'
import { launchSource } from '../../nodes/launch/launch-candidates.js'
import { mergeCandidates, mergeSource } from '../../nodes/merge/merge-candidates.js'
import { updateCandidates, updateSource } from '../../nodes/update/update-candidates.js'
import { witnessSource } from '../../nodes/witness/witness-candidates.js'
import { ownerChannelOfBus } from '../../owner/channel.js'
import { decisionsInForceAt, withDecisionsHeldAt } from '../../policy/shards.js'
import { NetWatch, pollLine } from '../../ports/netwatch.js'
import { requiredCheckOf } from '../../ports/snapshot.js'
import { causeGoneSource, closeCandidates, derivedQueues, downgradeParkedSource, dueAgainSource, noCardTreeSource, restartSource, reviewCandidates, settleSource, stopNoLongerHoldsSource } from '../../supervisor/derive-queues.js'
import { unendedStarts } from '../../supervisor/expected-time.js'
import { composeBusTickOn } from '../../supervisor/run-process.js'
import { realRequestTools } from '../../window/window-request-tools.js'
import { WindowRequests } from '../../window/window-requests.js'
import { projectedScript } from '../cli/projected-board.js'
import { claudeClient } from '../client/claude-client.js'
import { BOARD_PAGE_BUS } from './board-on-fake.js'
import { answerPartsOnFakeStore, busOnFakeStore, composeBusOnFakeStore, deadEndEventsOnFakeStore, decisionEventReadsOnFakeStore, eventsStampOnFakeStore, FAKE_LATER_SHARDS, FAKE_OWNER_QUESTION_ANSWERED, leaseHolderReadsOnFakeStore, netWatchBusOnFakeStore, openOwnerWaitOnFakeStore, prHistoryOnFakeStore, recutBusOnFakeStore, registerFakeQueueFunctions, runBusOnFakeStore, sliceParentsOnceOnFakeStore, slicesOnFakeStore, statusBusOnFakeStore, windowRequestBusOnFakeStore, witnessBusOnFakeStore } from './bus-fake.js'
import { Clock, FakeGitHub } from './github-fake.js'
import { BUS_CONTRACT, projectionsOnTheFake as busProjections, cardBusOnTheFake, cardTransitionsOnTheFake, LAUNCH_BUS } from './merge-bench.js'
import { contract, decisionReadsOnTheCard, decisionsAt, QUEUES, RULES } from './merge-detection.js'
import { UPDATE } from './update-detection.js'

const { appendEvent, openBus } = busOnFakeStore(DatabaseSync, Rejection)
const STATUS_BUS = statusBusOnFakeStore(Rejection)
const STAMP = eventsStampOnFakeStore(Rejection, { read: file => existsSync(file) ? readFileSync(file, 'utf8') : null, write: writeFileSync })
const DECISION_READS = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const REQUEST_TOOLS_BUS = { ...recutBusOnFakeStore(Rejection, BUS_CONTRACT, cardBusOnTheFake), ...WINDOW_REQUEST_BUS }
const NETWATCH_BUS = netWatchBusOnFakeStore(DatabaseSync, Rejection)
const PR_HISTORY = prHistoryOnFakeStore(Rejection, prs.all)
const LEASE_HOLDER_READS = leaseHolderReadsOnFakeStore(Rejection)
const slicesOf = slicesOnFakeStore(Rejection)
const sliceParentsOnce = sliceParentsOnceOnFakeStore(Rejection, contract, backfillPendingSliceParents)
const questionAnswered = (stop: string): string => `(${FAKE_OWNER_QUESTION_ANSWERED}(${stop}.id) = 1)`
const compose = composeBusOnFakeStore({
  cardFunctions: (db) => {
    registerCardFunctions(db, CARD_BLOCKS)
    registerFakeQueueFunctions(Rejection, db, prs.mergedCards)
  },
  questionAnswered: (db, stop) => ownerQuestionAnsweredOn(cardBusOnTheFake(db), stop, cardId => prs.ofCard(db, cardId).filter(row => row.state === 'merged').map(row => row.event_id)),
})
const NAMED_QUEUE_SOURCES: readonly { node: string, source: BusQueueSource }[] = [
  { node: 'answer', source: noCardTreeSource(QUEUES, prs) },
  { node: 'witness', source: witnessSource({ bus: witnessBusOnFakeStore(Rejection, contract, RULES), namesWitnesses: row => typeof row.text === 'string' && witnessesOf(row.text).length > 0 }) },
  { node: 'merge', source: mergeSource({ rules: RULES, laterShards: FAKE_LATER_SHARDS }) },
  { node: 'answer', source: downgradeParkedSource(QUEUES, prs) },
  { node: 'merge', source: dueAgainSource(QUEUES, prs, (db, ts) => [...mergeCandidates(db, ts, RULES), ...updateCandidates(db, ts, UPDATE)]) },
  { node: 'update', source: updateSource(UPDATE) },
  { node: 'review', source: causeGoneSource(QUEUES, prs, (db, ts) => reviewsTheCardDecisionReopens(decisionReadsOnTheCard(db, ts), reviewCandidates(db, ts, RULES), QUEUES.keyOf, key => UPDATE.bus.taskRow(db, key))) },
  { node: 'answer', source: stopNoLongerHoldsSource(QUEUES, prs, questionAnswered, cardBusOnTheFake) },
  { node: 'window', source: settleSource(QUEUES, prs, cardBusOnTheFake) },
  { node: 'restart', source: restartSource(prs, RULES) },
  { node: 'answer', source: answerSource(answerPartsOnFakeStore(Rejection, { cardsOf: cardBusOnTheFake, rules: RULES, continued: withDecidedContinuations, pullsOfCard: prs.ofCard, windowWho: WINDOW_WHO })) },
  { node: 'launch', source: launchSource(LAUNCH_BUS) },
]

function deadEndEvents(db: DatabaseSync): DeadEndEvents {
  return deadEndEventsOnFakeStore(Rejection, db, {
    cardsOf: cardBusOnTheFake,
    holdsOf: cardBusOnTheFake,
    mergedCards: prs.mergedCards,
    decisionsAt: decisionsInForceAt,
    openOwnerWait: openOwnerWaitOnFakeStore(Rejection),
    nobodyHolds: (at, heldElsewhere, ignoredActor) => cardsNobodyHoldsOn(cardBusOnTheFake(at), heldElsewhere, ignoredActor),
  })
}

function cardsDeferredByTheOwner(db: DatabaseSync): number[] {
  const lastPerCard = (type: typeof CARD_DEFERRED | typeof CARD_MOVED): Map<number, number> => new Map(slicesOf(db).slice(type, []).filter(event => event.card !== null).map(event => [event.card!, event.id]))
  const moved = lastPerCard(CARD_MOVED)
  return [...lastPerCard(CARD_DEFERRED)].filter(([card, id]) => (moved.get(card) ?? 0) < id).map(([card]) => card)
}

const CANDIDATES: readonly NodeCandidates[] = [
  ...NAMED_QUEUE_SOURCES.map(({ node, source }): NodeCandidates => ({ node, selects: (db, ts) => [...(source.requeue?.(db, ts) ?? []).map(row => row.card_id), ...(source.enqueue?.(db, ts) ?? []).map(task => task.cardId)] })),
  { node: 'review', selects: (db, ts) => reviewCandidates(db, ts, RULES).map(task => task.cardId) },
  { node: 'merge', selects: (db, ts) => mergeCandidates(db, ts, RULES).map(task => task.cardId) },
  { node: 'close', selects: (db, ts) => closeCandidates(db, ts, RULES).map(task => task.cardId) },
  { node: 'supervisor', selects: db => unendedStarts(LEASE_HOLDER_READS, db).map(start => start.card_id) },
  { node: OWNER, selects: db => [...deadEndEvents(db).cardsOfUnclosedOwnerWaits(), ...cardsDeferredByTheOwner(db)] },
]

const RUN_BUS = runBusOnFakeStore(DatabaseSync, Rejection, STAMP, {
  compose,
  projections: busProjections,
  cards: cardTransitionsOnTheFake,
  client: () => claudeClient,
  deriveQueues: (db, ts) => {
    sliceParentsOnce(db, ts)
    return derivedQueues(db, ts, { queues: QUEUES, prs, sources: NAMED_QUEUE_SOURCES.map(named => named.source), mayRequeue: RULES.mayRequeue, decisionsAt, held: (bus, at, work) => withDecisionsHeldAt(bus, new Date(at), work), cardBus: cardBusOnTheFake })
  },
  deadEndParts: db => ({ selecting: (card, ts) => selectingNodes(db, ts, CANDIDATES, card), events: deadEndEvents(db), relaunchesOnItsAnswer }),
  netWatchOf: (db, gitHub, clock, name) => new NetWatch(NETWATCH_BUS, db, gitHub, clock, name, () => requiredCheckOf(readAttachRecord), PR_HISTORY),
  pollLine: poll => pollLine(poll as Poll),
  windowRequests: (db, busPath, clock, home, repo, env, projections) => new WindowRequests(db, clock, realRequestTools(REQUEST_TOOLS_BUS, db, busPath, repo, env, projections, DECISION_READS), WINDOW_REQUEST_BUS, ownerChannelOfBus(home, busPath)),
})

function composeBusTick(db: DatabaseSync, busPath: string, gitHub: GitHub, post: GitHubPost, clock: () => Date, home: string): ReturnType<typeof composeBusTickOn<ReturnType<typeof busProjections>>> {
  return composeBusTickOn(RUN_BUS, db, busPath, gitHub, post, clock, home)
}

const HEAD = 'b'.repeat(40)
const NEXT = 'c'.repeat(40)
const NOW = new Date('2026-10-20T08:00:00.000Z')
const UNDER_FULL_SUITE_LOAD_MS = 5 * 60_000
const MERGE_TECHNICAL_REASONS: Record<MergeTechnicalReason, boolean> = {
  version_pr_open: false,
  not_mergeable: false,
  not_a_candidate: false,
  held_for_owner: false,
  outside_touches: false,
  owner_question_open: false,
  no_pass_on_head: false,
  needs_update: false,
  stale_head: true,
  github_error: true,
  ci_not_ready: true,
  ci_red: true,
  review_failed: true,
  no_isolation: true,
  wrong_base: true,
  not_mine: true,
  witness: true,
  kept_by_push_policy: true,
}
const MERGE_AUTHORITY_RULES: Record<AuthorityRule, true> = {
  version_pr: true,
  no_shard_merge: true,
  owner_merges_unread: true,
  owner_by_risk: true,
  reserved: true,
  decision_unread: true,
  owner_without_shard: true,
  r1: true,
  no_matrix_count_line: true,
  unsandboxed_command: true,
  ratchet_grows: true,
  known_violations_grow: true,
}

beforeEach(() => {
  vi.stubEnv('BUS_RERUN', '')
})

function unopenedBus(): DatabaseSync {
  return openBus(path.join(mkdtempSync(path.join(tmpdir(), 'bus-pr-status-')), 'bus.db'))
}

function bus(): DatabaseSync {
  const db = unopenedBus()
  expect(setStepStatuses(STATUS_BUS, db, recorder().post, () => NOW)).toEqual([])
  return db
}

function step(db: DatabaseSync, type: string, head: string | null, payload: Record<string, unknown>, actor = 'worker:review:s1'): void {
  appendEvent(db, { ts: NOW.toISOString(), type, actor, cardId: 1091, pr: 950, head, dedupeKey: `${type}:${JSON.stringify(payload)}:${head}`, payload, legacy: false })
}

function pullRequest(db: DatabaseSync, head: string, state: 'open' | 'closed' | 'merged'): void {
  step(db, 'test.pr', head, { state })
  db.prepare(`INSERT INTO prs (pr, card_id, head, state, event_id) VALUES (950, 1091, ?, ?, (SELECT max(id) FROM events))
    ON CONFLICT (pr) DO UPDATE SET head = excluded.head, state = excluded.state, event_id = excluded.event_id`).run(head, state)
}

function recorder(): { post: GitHubPost, calls: [string, Record<string, string>][] } {
  const calls: [string, Record<string, string>][] = []
  return { calls, post: (endpoint, fields) => {
    calls.push([endpoint, fields])
    return { status: 201, headers: {}, body: null }
  } }
}

function executedStatuses(db: DatabaseSync): unknown[] {
  return db.prepare(`SELECT json_extract(payload, '$.command') AS command, json_extract(payload, '$.endpoint') AS endpoint, json_extract(payload, '$.status') AS status FROM events WHERE type = ? ORDER BY id`).all(COMMAND_EXECUTED).map(row => ({ ...row }))
}

function count(db: DatabaseSync, type: string): number {
  return Number((db.prepare('SELECT count(*) AS n FROM events WHERE type = ?').get(type) as { n: number }).n)
}

function tickedBus(): { db: DatabaseSync, busPath: string, root: string, clock: Clock } {
  const root = mkdtempSync(path.join(tmpdir(), 'bus-pr-status-'))
  vi.stubEnv(HANDOFF_DIR_VARIABLE, root)
  return { db: openBus(path.join(root, 'bus.db')), busPath: path.join(root, 'bus.db'), root, clock: new Clock() }
}

function openOn(head: string): FakeGitHub {
  const gitHub = new FakeGitHub()
  gitHub.open({ number: 950, head })
  return gitHub
}

describe('the PR status check the bus sets', () => {
  it('the bus sets the status check mikoshi: <step> on the PR head at each step', () => {
    const { db, busPath, root, clock } = tickedBus()
    const gitHub = openOn(HEAD)
    const { post, calls } = recorder()
    const { busTick } = composeBusTick(db, busPath, gitHub.client, post, clock.now, root)
    expect(busTick.run()?.poll.kind).toBe('ticked')
    step(db, 'pr.opened', null, { pr: 950 }, 'worker:shift:1')
    step(db, 'task.leased', HEAD, { task_key: 'review:1091:950', queue: 'review', lease_gen: 1 })
    step(db, 'review.recorded', HEAD, { head: HEAD, verdict: 'changes' })
    clock.advance(TICK_MS)
    expect(busTick.run()?.poll.kind).toBe('ticked')
    gitHub.open({ number: 950, head: NEXT })
    step(db, 'card.answered', NEXT, { from: HEAD, to: NEXT }, 'worker:answer:s2')
    step(db, 'review.recorded', NEXT, { head: NEXT, verdict: 'pass' })
    step(db, 'merge.done', NEXT, { commit: 'd'.repeat(40), rule: 'auto' }, 'worker:merge:s3')
    step(db, 'node.equivalence', null, { same: [] })
    clock.advance(TICK_MS)
    expect(busTick.run()?.poll.kind).toBe('ticked')
    expect(calls).toEqual([
      [`repos/{owner}/{repo}/statuses/${HEAD}`, { state: 'pending', context: STATUS_CONTEXT, description: 'mikoshi: opened' }],
      [`repos/{owner}/{repo}/statuses/${HEAD}`, { state: 'pending', context: STATUS_CONTEXT, description: 'mikoshi: review' }],
      [`repos/{owner}/{repo}/statuses/${HEAD}`, { state: 'pending', context: STATUS_CONTEXT, description: 'mikoshi: review changes' }],
      [`repos/{owner}/{repo}/statuses/${NEXT}`, { state: 'pending', context: STATUS_CONTEXT, description: 'mikoshi: answered' }],
      [`repos/{owner}/{repo}/statuses/${NEXT}`, { state: 'success', context: STATUS_CONTEXT, description: 'mikoshi: review pass' }],
      [`repos/{owner}/{repo}/statuses/${NEXT}`, { state: 'success', context: STATUS_CONTEXT, description: 'mikoshi: merged' }],
    ])
    clock.advance(TICK_MS)
    busTick.run()
    expect(calls).toHaveLength(6)
    step(db, 'card.stopped', NEXT, { reason: 'fault' }, 'worker:launch:s4')
    clock.advance(TICK_MS)
    busTick.run()
    expect(calls.at(-1)).toEqual([`repos/{owner}/{repo}/statuses/${NEXT}`, { state: 'failure', context: STATUS_CONTEXT, description: 'mikoshi: stopped' }])
    expect(count(db, PR_STATUS_SET)).toBe(7)
    db.close()
    vi.unstubAllEnvs()
  })

  it('a closed pull request gets no status', () => {
    const db = bus()
    pullRequest(db, HEAD, 'closed')
    step(db, 'task.leased', HEAD, { task_key: 'review:1091:950', queue: 'review', lease_gen: 1 })
    pullRequest(db, HEAD, 'merged')
    step(db, 'card.stopped', HEAD, { reason: 'fault' }, 'worker:launch:s4')
    const { post, calls } = recorder()
    expect(setStepStatuses(STATUS_BUS, db, post, () => NOW)).toEqual([])
    expect(calls).toEqual([])
    pullRequest(db, HEAD, 'open')
    step(db, 'merge.done', HEAD, { commit: 'd'.repeat(40), rule: 'auto' }, 'worker:merge:s3')
    expect(setStepStatuses(STATUS_BUS, db, post, () => NOW).map(status => status.step)).toEqual(['merged'])
  })

  it('a step on a head the open pull request has moved past gets no status', () => {
    const db = bus()
    pullRequest(db, NEXT, 'open')
    step(db, 'review.recorded', HEAD, { head: HEAD, verdict: 'changes' })
    step(db, 'review.recorded', NEXT, { head: NEXT, verdict: 'pass' })
    const { post, calls } = recorder()
    expect(setStepStatuses(STATUS_BUS, db, post, () => NOW).map(status => status.step)).toEqual(['review pass'])
    expect(calls.map(([endpoint]) => endpoint)).toEqual([`repos/{owner}/{repo}/statuses/${NEXT}`])
  })

  it('a first run on a journal with history makes no GitHub call for a closed pull request', () => {
    const db = unopenedBus()
    pullRequest(db, HEAD, 'open')
    for (let gen = 1; gen <= 50; gen += 1)
      step(db, 'task.leased', HEAD, { task_key: 'review:1091:950', queue: 'review', lease_gen: gen })
    pullRequest(db, HEAD, 'closed')
    const { post, calls } = recorder()
    expect(setStepStatuses(STATUS_BUS, db, post, () => NOW)).toEqual([])
    expect(calls).toEqual([])
    pullRequest(db, HEAD, 'open')
    expect(setStepStatuses(STATUS_BUS, db, post, () => NOW)).toEqual([])
    expect(calls).toEqual([])
    step(db, 'merge.done', HEAD, { commit: 'd'.repeat(40), rule: 'auto' }, 'worker:merge:s3')
    expect(setStepStatuses(STATUS_BUS, db, post, () => NOW).map(status => status.step)).toEqual(['merged'])
    expect(calls).toHaveLength(1)
  })

  it(`a tick with 10000 events behind the cursor ends within N calls, N = ${STATUS_BATCH}, and the next tick takes the next N`, () => {
    const { db, busPath, root, clock } = tickedBus()
    const { post, calls } = recorder()
    const { busTick } = composeBusTick(db, busPath, openOn(HEAD).client, post, clock.now, root)
    expect(busTick.run()?.poll.kind).toBe('ticked')
    for (let gen = 1; gen <= 10_000; gen += 1)
      step(db, 'task.leased', HEAD, { task_key: 'review:1091:950', queue: gen % 2 === 0 ? 'review' : 'answer', lease_gen: gen })
    clock.advance(TICK_MS)
    expect(busTick.run()?.poll.kind).toBe('ticked')
    expect(calls).toHaveLength(STATUS_BATCH)
    clock.advance(TICK_MS)
    expect(busTick.run()?.poll.kind).toBe('ticked')
    expect(calls).toHaveLength(2 * STATUS_BATCH)
    expect(count(db, PR_STATUS_SET)).toBe(2 * STATUS_BATCH)
    db.close()
    vi.unstubAllEnvs()
  }, UNDER_FULL_SUITE_LOAD_MS)

  it('with the status node switched off a tick makes no status call, and switched back on the next tick posts', () => {
    const { db, busPath, root, clock } = tickedBus()
    const { post, calls } = recorder()
    const { busTick } = composeBusTick(db, busPath, openOn(HEAD).client, post, clock.now, root)
    expect(busTick.run()?.poll.kind).toBe('ticked')
    writeFileSync(path.join(path.dirname(busPath), STATUS_OFF_FILE), '')
    step(db, 'task.leased', HEAD, { task_key: 'review:1091:950', queue: 'review', lease_gen: 1 })
    clock.advance(TICK_MS)
    expect(busTick.run()?.poll.kind).toBe('ticked')
    expect(calls).toEqual([])
    rmSync(path.join(path.dirname(busPath), STATUS_OFF_FILE))
    clock.advance(TICK_MS)
    expect(busTick.run()?.poll.kind).toBe('ticked')
    expect(calls.map(([endpoint]) => endpoint)).toEqual([`repos/{owner}/{repo}/statuses/${HEAD}`])
    db.close()
    vi.unstubAllEnvs()
  })

  it('a bus tick whose status post GitHub refuses for now still ticks, and the next tick posts the step', () => {
    const { db, busPath, root, clock } = tickedBus()
    let status = 502
    const calls: string[] = []
    const lines: string[] = []
    const post: GitHubPost = (endpoint) => {
      calls.push(endpoint)
      return { status, headers: {}, body: null }
    }
    const { busTick } = composeBusTick(db, busPath, openOn(HEAD).client, post, clock.now, root)
    expect(busTick.run()?.poll.kind).toBe('ticked')
    step(db, 'task.leased', HEAD, { task_key: 'review:1091:950', queue: 'review', lease_gen: 1 })
    const log = vi.spyOn(console, 'log').mockImplementation((line: unknown) => {
      lines.push(String(line))
    })
    clock.advance(TICK_MS)
    expect(busTick.run()?.poll.kind).toBe('ticked')
    log.mockRestore()
    expect(lines).toContain(`${PREFIX}PR #950 ${HEAD}: GitHub answered 502 to the status ${STATUS_CONTEXT}: review; the step is not recorded and is posted again on the next run`)
    expect(count(db, PR_STATUS_SET)).toBe(0)
    expect(executedStatuses(db)).toEqual([{ command: 'status', endpoint: `repos/{owner}/{repo}/statuses/${HEAD}`, status: 502 }])
    status = 201
    clock.advance(TICK_MS)
    expect(busTick.run()?.poll.kind).toBe('ticked')
    expect(calls).toEqual([`repos/{owner}/{repo}/statuses/${HEAD}`, `repos/{owner}/{repo}/statuses/${HEAD}`])
    expect(count(db, PR_STATUS_SET)).toBe(1)
    expect(executedStatuses(db)).toEqual([502, 201].map(answered => ({ command: 'status', endpoint: `repos/{owner}/{repo}/statuses/${HEAD}`, status: answered })))
    db.close()
    vi.unstubAllEnvs()
  })

  it('the board projected after a tick shows what the same tick posted', () => {
    const { db, busPath, root, clock } = tickedBus()
    const post: GitHubPost = () => {
      step(db, 'card.fell', null, { reason: 'posted' }, 'worker:launch:s4')
      return { status: 201, headers: {}, body: null }
    }
    const { busTick } = composeBusTick(db, busPath, openOn(HEAD).client, post, clock.now, root)
    expect(busTick.run()?.poll.kind).toBe('ticked')
    step(db, 'task.leased', HEAD, { task_key: 'review:1091:950', queue: 'review', lease_gen: 1 })
    clock.advance(TICK_MS)
    expect(busTick.run()?.poll.kind).toBe('ticked')
    const board = boardProjection(BOARD_PAGE_BUS, db, busPath, TICK_MS)
    board.project(clock.now())
    expect(projectedScript(board.dataFile, file => existsSync(file) ? readFileSync(file, 'utf8') : undefined)).toContain('card #1091 fell')
    db.close()
    vi.unstubAllEnvs()
  })

  it('a bus tick whose status post breaks on something other than a GitHub answer logs it under the pr-status prefix and still ticks', () => {
    const { db, busPath, root, clock } = tickedBus()
    const lines: string[] = []
    const broken: GitHubPost = () => {
      throw new Error('spawnSync gh ENOENT')
    }
    const { busTick } = composeBusTick(db, busPath, openOn(HEAD).client, broken, clock.now, root)
    expect(busTick.run()?.poll.kind).toBe('ticked')
    step(db, 'task.leased', HEAD, { task_key: 'review:1091:950', queue: 'review', lease_gen: 1 })
    const log = vi.spyOn(console, 'log').mockImplementation((line: unknown) => {
      lines.push(String(line))
    })
    clock.advance(TICK_MS)
    expect(busTick.run()?.poll.kind).toBe('ticked')
    log.mockRestore()
    expect(lines).toContain(`${PREFIX}the status step broke and recorded nothing, the bus tick goes on: spawnSync gh ENOENT`)
    db.close()
    vi.unstubAllEnvs()
  })

  it('a 401, an expired or revoked token, records nothing and the step is posted on the next run', () => {
    const db = bus()
    pullRequest(db, HEAD, 'open')
    step(db, 'task.leased', HEAD, { task_key: 'review:1091:950', queue: 'review', lease_gen: 1 })
    const unauthorized: GitHubPost = () => ({ status: 401, headers: {}, body: null })
    expect(() => setStepStatuses(STATUS_BUS, db, unauthorized, () => NOW)).toThrow(/401/)
    expect(count(db, PR_STATUS_SET) + count(db, PR_STATUS_REFUSED)).toBe(0)
    const { post, calls } = recorder()
    expect(setStepStatuses(STATUS_BUS, db, post, () => NOW).map(status => status.step)).toEqual(['review'])
    expect(calls).toHaveLength(1)
  })

  it('a status GitHub refuses for good, a 422 on a head that is gone, is recorded as refused and the later steps are still posted', () => {
    const db = bus()
    pullRequest(db, HEAD, 'open')
    step(db, 'task.leased', HEAD, { task_key: 'review:1091:950', queue: 'review', lease_gen: 1 })
    step(db, 'merge.done', HEAD, { commit: 'd'.repeat(40), rule: 'auto' }, 'worker:merge:s3')
    let calls = 0
    const gone: GitHubPost = () => {
      calls += 1
      return { status: calls === 1 ? 422 : 201, headers: {}, body: null }
    }
    expect(setStepStatuses(STATUS_BUS, db, gone, () => NOW)).toEqual([
      { pr: 950, head: HEAD, step: 'review', state: 'pending', refused: 422 },
      { pr: 950, head: HEAD, step: 'merged', state: 'success' },
    ])
    expect(count(db, PR_STATUS_REFUSED)).toBe(1)
    const again = recorder()
    expect(setStepStatuses(STATUS_BUS, db, again.post, () => NOW)).toEqual([])
    expect(again.calls).toEqual([])
  })

  it('a short lock on the bus does not break the status step', () => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), 'bus-pr-status-')), 'bus.db')
    const db = openBus(file)
    expect(setStepStatuses(STATUS_BUS, db, recorder().post, () => NOW)).toEqual([])
    const worker = openBus(file)
    pullRequest(db, HEAD, 'open')
    step(db, 'task.leased', HEAD, { task_key: 'review:1091:950', queue: 'review', lease_gen: 1 })
    step(db, 'merge.done', HEAD, { commit: 'd'.repeat(40), rule: 'auto' }, 'worker:merge:s3')
    const writingMeanwhile: GitHubPost = (endpoint, fields) => {
      step(worker, 'test.meanwhile', null, { endpoint, fields })
      return { status: 201, headers: {}, body: null }
    }
    expect(setStepStatuses(STATUS_BUS, db, writingMeanwhile, () => NOW).map(status => status.step)).toEqual(['review', 'merged'])
    expect(count(db, PR_STATUS_SET)).toBe(2)
    worker.close()
    db.close()
  })

  it('a skipped review and a merge refusal set a final status', () => {
    const db = bus()
    pullRequest(db, HEAD, 'open')
    appendEvent(db, { ts: NOW.toISOString(), type: 'decision.recorded', actor: 'owner', cardId: null, pr: null, head: null, dedupeKey: 'decision.recorded:131', payload: { decision_id: 131, text: `allow-merge PR #950 at ${HEAD.slice(0, 8)}`, scope: [1091], source: 'owner' }, legacy: false })
    appendEvent(db, { ts: NOW.toISOString(), type: 'decision.recorded', actor: 'owner', cardId: null, pr: null, head: null, dedupeKey: 'decision.recorded:132', payload: { decision_id: 132, text: 'no merge before the release', scope: [], source: 'owner' }, legacy: false })
    step(db, 'policy.denied', HEAD, { command: 'merge', kind: 'technical', reason: 'version_pr_open' }, 'policy')
    step(db, 'policy.denied', HEAD, { command: 'merge', kind: 'authority', rule: 'owner_by_risk', refused: true }, 'policy')
    const { post, calls } = recorder()
    expect(setStepStatuses(STATUS_BUS, db, post, () => NOW).map(({ step, state }) => [step, state])).toEqual([
      ['merge allowed by the owner, D-131', 'success'],
      ['merge held: version_pr_open', 'error'],
      ['merge refused: owner_by_risk', 'failure'],
    ])
    expect(calls.map(([endpoint]) => endpoint)).toEqual(Array.from({ length: 3 }).fill(`repos/{owner}/{repo}/statuses/${HEAD}`))
  })

  it('every merge denial reason sets a terminal status naming the reason', () => {
    const denials = [
      ...Object.entries(MERGE_TECHNICAL_REASONS).map(([reason, refused]) => ({ kind: 'technical', reason, ...(refused ? { refused } : {}) })),
      ...Object.keys(MERGE_AUTHORITY_RULES).map(rule => ({ kind: 'authority', rule, refused: true })),
    ]
    for (const denial of denials) {
      const db = bus()
      pullRequest(db, HEAD, 'open')
      step(db, 'task.leased', HEAD, { task_key: 'merge:1091:950', queue: 'merge', lease_gen: 1 })
      step(db, 'policy.denied', HEAD, { command: 'merge', detail: 'x', ...denial }, 'policy')
      const { post, calls } = recorder()
      setStepStatuses(STATUS_BUS, db, post, () => NOW)
      const named = 'reason' in denial ? denial.reason : denial.rule
      const expected = denial.refused === true ? { state: 'failure', description: `mikoshi: merge refused: ${named}` } : { state: 'error', description: `mikoshi: merge held: ${named}` }
      expect(calls.at(-1), named).toEqual([`repos/{owner}/{repo}/statuses/${HEAD}`, { context: STATUS_CONTEXT, ...expected }])
      db.close()
    }
  })

  it('a recorded witness verdict sets a final status', () => {
    const db = bus()
    pullRequest(db, HEAD, 'open')
    step(db, 'task.leased', HEAD, { task_key: 'witness:1091:950', queue: 'witness', lease_gen: 1 })
    step(db, 'witness.recorded', HEAD, { head: HEAD, base: 'a'.repeat(40), cardBody: 'x', verdict: 'green', detail: '' })
    step(db, 'task.leased', HEAD, { task_key: 'witness:1091:950', queue: 'witness', lease_gen: 2 })
    const { post, calls } = recorder()
    expect(setStepStatuses(STATUS_BUS, db, post, () => NOW).map(({ step, state }) => [step, state])).toEqual([
      ['witness', 'pending'],
      ['witness green', 'success'],
    ])
    expect(calls.at(-1)).toEqual([`repos/{owner}/{repo}/statuses/${HEAD}`, { state: 'success', context: STATUS_CONTEXT, description: 'mikoshi: witness green' }])
    step(db, 'witness.recorded', HEAD, { head: HEAD, base: 'e'.repeat(40), cardBody: 'x', verdict: 'red', detail: 'W1 exited 1' })
    expect(setStepStatuses(STATUS_BUS, db, post, () => NOW).map(({ step, state }) => [step, state])).toEqual([['witness red', 'failure']])
  })

  it('a witness that could not check is published apart from red and is not a success', () => {
    const db = bus()
    pullRequest(db, HEAD, 'open')
    step(db, 'witness.recorded', HEAD, { head: HEAD, base: 'a'.repeat(40), cardBody: 'x', verdict: 'unchecked', detail: 'http://127.0.0.1:1/ did not answer' })
    const { post, calls } = recorder()
    expect(setStepStatuses(STATUS_BUS, db, post, () => NOW).map(({ step, state }) => [step, state])).toEqual([['witness could not check', 'pending']])
    expect(calls.at(-1)).toEqual([`repos/{owner}/{repo}/statuses/${HEAD}`, { state: 'pending', context: STATUS_CONTEXT, description: 'mikoshi: witness could not check' }])
    step(db, 'witness.recorded', HEAD, { head: HEAD, base: 'e'.repeat(40), cardBody: 'x', verdict: 'failed', detail: 'an older verdict' })
    expect(setStepStatuses(STATUS_BUS, db, post, () => NOW).map(({ step, state }) => [step, state])).toEqual([['witness red', 'failure']])
  })

  it('the same status twice on a head writes one pr.status.set: a status is posted only on change', () => {
    const db = bus()
    pullRequest(db, HEAD, 'open')
    for (let gen = 1; gen <= 3; gen += 1)
      step(db, 'task.leased', HEAD, { task_key: 'merge:1091:950', queue: 'merge', lease_gen: gen })
    step(db, 'policy.denied', HEAD, { command: 'merge', kind: 'authority', rule: 'owner_by_risk', refused: true }, 'policy')
    step(db, 'task.leased', HEAD, { task_key: 'merge:1091:950', queue: 'merge', lease_gen: 4 })
    const { post, calls } = recorder()
    expect(setStepStatuses(STATUS_BUS, db, post, () => NOW).map(({ step, state }) => [step, state])).toEqual([
      ['merge', 'pending'],
      ['merge refused: owner_by_risk', 'failure'],
      ['merge', 'pending'],
    ])
    expect(calls).toHaveLength(3)
    expect(count(db, PR_STATUS_SET)).toBe(3)
    step(db, 'task.leased', HEAD, { task_key: 'merge:1091:950', queue: 'merge', lease_gen: 5 })
    expect(setStepStatuses(STATUS_BUS, db, post, () => NOW)).toEqual([])
    expect(count(db, PR_STATUS_SET)).toBe(3)
  })

  it('a withdrawn task posts the status its head had before the lease, once, and a requeued one posts nothing', () => {
    const db = bus()
    pullRequest(db, HEAD, 'open')
    step(db, 'review.recorded', HEAD, { head: HEAD, verdict: 'changes' })
    step(db, 'task.leased', HEAD, { task_key: 'answer:1091:950', queue: 'answer', lease_gen: 1 })
    step(db, 'task.failed', HEAD, { task_key: 'answer:1091:950', queue: 'answer', lease_gen: 1, reason: 'fault', next: 'queued' }, 'worker:answer:s2')
    step(db, 'task.leased', HEAD, { task_key: 'answer:1091:950', queue: 'answer', lease_gen: 2 })
    step(db, 'task.failed', HEAD, { task_key: 'answer:1091:950', queue: 'answer', lease_gen: 2, reason: 'nothing_to_answer', next: 'withdrawn' }, 'worker:answer:s2')
    step(db, 'task.withdrawn', HEAD, { task_key: 'answer:1091:950', queue: 'answer' }, 'worker:queue:bus')
    const { post, calls } = recorder()
    expect(setStepStatuses(STATUS_BUS, db, post, () => NOW).map(({ step, state }) => [step, state])).toEqual([
      ['review changes', 'pending'],
      ['answer', 'pending'],
      ['review changes', 'pending'],
    ])
    expect(calls.at(-1)).toEqual([`repos/{owner}/{repo}/statuses/${HEAD}`, { state: 'pending', context: STATUS_CONTEXT, description: 'mikoshi: review changes' }])
  })

  it('a status GitHub refuses for now, a 5xx, is not recorded, so the cursor stays and the next run posts it again', () => {
    const db = bus()
    pullRequest(db, HEAD, 'open')
    step(db, 'task.leased', HEAD, { task_key: 'review:1091:950', queue: 'review', lease_gen: 1 })
    step(db, 'merge.done', HEAD, { commit: 'd'.repeat(40), rule: 'auto' }, 'worker:merge:s3')
    let calls = 0
    const refusing: GitHubPost = () => {
      calls += 1
      return { status: calls === 2 ? 502 : 201, headers: {}, body: null }
    }
    expect(() => setStepStatuses(STATUS_BUS, db, refusing, () => NOW)).toThrow(/502/)
    expect(count(db, PR_STATUS_SET)).toBe(1)
    const { post, calls: retried } = recorder()
    expect(setStepStatuses(STATUS_BUS, db, post, () => NOW).map(status => status.step)).toEqual(['merged'])
    expect(retried).toHaveLength(1)
  })
})
