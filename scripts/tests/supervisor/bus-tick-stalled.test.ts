import type { GitHubPost } from '../../core/pr-status.js'
import type { GitHub } from '../../ports/github.js'
import type { Poll } from '../../ports/netwatch.js'
import type { QueuedTask } from '../bus/bus-fake.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readAttachRecord } from '../../../src/commands/attach/record.js'
import { selectingNodes } from '../../ci/card-automaton.js'
import { cardsNobodyHoldsOn } from '../../core/cards-nobody-holds.js'
import { CARD_SESSION_ENDED, SESSION_HEARTBEAT, SESSION_STALLED } from '../../core/events.js'
import * as prs from '../../core/pr-readings.js'
import { Rejection } from '../../core/stored-event.js'
import { relaunchesOnItsAnswer } from '../../nodes/answer/answered-stop-route.js'
import { ownerChannelOfBus } from '../../owner/channel.js'
import { decisionsInForceAt, withDecisionsHeldAt } from '../../policy/shards.js'
import { NetWatch, pollLine } from '../../ports/netwatch.js'
import { OsProcessTable } from '../../ports/process-table.js'
import { requiredCheckOf } from '../../ports/snapshot.js'
import { derivedQueues } from '../../supervisor/derive-queues.js'
import { busProcessTable, composeBusTickOn } from '../../supervisor/run-process.js'
import { NO_PROGRESS_LINES, STALLED_ACTOR, StalledSessions } from '../../supervisor/stalled-sessions.js'
import { realRequestTools } from '../../window/window-request-tools.js'
import { WindowRequests } from '../../window/window-requests.js'
import { busOnFakeStore, deadEndEventsOnFakeStore, decisionEventReadsOnFakeStore, eventsStampOnFakeStore, keyOf, netWatchBusOnFakeStore, openOwnerWaitOnFakeStore, prHistoryOnFakeStore, recutBusOnFakeStore, registerFakeQueueFunctions, runBusOnFakeStore, windowRequestBusOnFakeStore } from '../bus/bus-fake.js'
import { Clock, FakeGitHub } from '../bus/github-fake.js'
import { BUS_CONTRACT, projectionsOnTheFake as busProjections, cardBusOnTheFake, cardTransitionsOnTheFake, LAUNCH_BUS } from '../bus/merge-bench.js'
import { decisionsAt, QUEUES, RULES } from '../bus/merge-detection.js'
import { claudeClient } from '../client/claude-client.js'

const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const REQUEST_TOOLS_BUS = { ...recutBusOnFakeStore(Rejection, BUS_CONTRACT, cardBusOnTheFake), ...WINDOW_REQUEST_BUS }
const DECISION_READS = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)
const NETWATCH_BUS = netWatchBusOnFakeStore(DatabaseSync, Rejection)
const PR_HISTORY = prHistoryOnFakeStore(Rejection, prs.all)
const RUN_BUS = runBusOnFakeStore(DatabaseSync, Rejection, eventsStampOnFakeStore(Rejection, { read: () => null, write: () => {} }), {
  compose: (db) => {
    registerFakeQueueFunctions(Rejection, db, prs.mergedCards)
    return db
  },
  projections: busProjections,
  cards: cardTransitionsOnTheFake,
  client: () => claudeClient,
  deriveQueues: (db, ts) => derivedQueues(db, ts, { queues: QUEUES, prs, sources: [], mayRequeue: RULES.mayRequeue, decisionsAt, held: (bus, at, work) => withDecisionsHeldAt(bus, new Date(at), work), cardBus: cardBusOnTheFake }),
  deadEndParts: db => ({
    selecting: (card, ts) => selectingNodes(db, ts, [], card),
    events: deadEndEventsOnFakeStore(Rejection, db, {
      cardsOf: cardBusOnTheFake,
      holdsOf: cardBusOnTheFake,
      mergedCards: prs.mergedCards,
      decisionsAt: decisionsInForceAt,
      openOwnerWait: openOwnerWaitOnFakeStore(Rejection),
      nobodyHolds: (at, heldElsewhere, ignoredActor) => cardsNobodyHoldsOn(cardBusOnTheFake(at), heldElsewhere, ignoredActor),
    }),
    relaunchesOnItsAnswer,
  }),
  netWatchOf: (db, gitHub, clock, name) => new NetWatch(NETWATCH_BUS, db, gitHub, clock, name, () => requiredCheckOf(readAttachRecord), PR_HISTORY),
  pollLine: poll => pollLine(poll as Poll),
  windowRequests: (db, busPath, clock, home, repo, env, projections) => new WindowRequests(db, clock, realRequestTools(REQUEST_TOOLS_BUS, db, busPath, repo, env, projections, DECISION_READS), WINDOW_REQUEST_BUS, ownerChannelOfBus(home, busPath)),
})

function composeBusTick(db: DatabaseSync, busPath: string, gitHub: GitHub, post: GitHubPost, clock: () => Date, home: string): ReturnType<typeof composeBusTickOn<ReturnType<typeof busProjections>>> {
  return composeBusTickOn(RUN_BUS, db, busPath, gitHub, post, clock, home)
}

const { appendEvent, leaseQueued, openBus, queueTask } = busOnFakeStore(DatabaseSync, Rejection)

const SILENT_SESSION = 'bus-tick-silent-session-no-process-carries-this-id'
const MINUTE_MS = 60_000
const roots: string[] = []
const opened: DatabaseSync[] = []

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const db of opened.splice(0))
    db.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

const noPost: GitHubPost = () => {
  throw new Error('a bus tick with no open PR posts no status')
}

describe('the bus tick and the silent sessions', () => {
  it('a bus tick built by composeBusTick closes or reports a silent session through StalledSessions', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'bus-tick-stalled-'))
    roots.push(root)
    const busPath = path.join(root, 'bus.db')
    const db = openBus(busPath)
    opened.push(db)
    const clock = new Clock()
    const task: QueuedTask = { queue: 'launch', cardId: 1753, generation: 'g1' }
    queueTask(db, clock.now().toISOString(), task)
    const lease = leaseQueued(db, clock.now().toISOString(), keyOf(task), 'worker:launch:worker-1')!
    appendEvent(db, { ts: new Date(clock.ms + MINUTE_MS).toISOString(), type: SESSION_HEARTBEAT, actor: 'worker:launch:worker-1', cardId: lease.cardId, pr: null, head: null, dedupeKey: `${SESSION_HEARTBEAT}:${lease.taskKey}:silent`, payload: { task_key: lease.taskKey, lease_gen: lease.leaseGen, session: SILENT_SESSION, context: 1000 }, legacy: false })
    clock.advance(NO_PROGRESS_LINES.launch + 5 * MINUTE_MS)

    const { busTick } = composeBusTick(db, busPath, new FakeGitHub().client, noPost, clock.now, root)
    expect(busTick.run()).toMatchObject({ poll: { kind: 'ticked' } })

    const handled = db.prepare('SELECT type, payload FROM events WHERE type IN (?, ?) AND card_id = ? AND actor = ?').all(CARD_SESSION_ENDED, SESSION_STALLED, task.cardId, STALLED_ACTOR) as { type: string, payload: string }[]
    expect(handled.map(row => ({ type: row.type, ...JSON.parse(row.payload) as Record<string, unknown> }))).toMatchObject([{ session: SILENT_SESSION }])
  })
})

describe('the bus tick reads the card trees through the client the bus builds', () => {
  it('the table composeBusTick hands to StalledSessions lists the client cwds instead of reporting them unreadable', () => {
    expect(busProcessTable(claudeClient).clientCwds()).toMatchObject({ kind: 'listed' })
  })

  it('a table built with no client names no process, which is why the bus never builds one for the undriven sweep', () => {
    expect(new OsProcessTable().clientCwds()).toMatchObject({ kind: 'unreadable' })
  })

  it('stalledSessions cannot be built without the reader of the card trees', () => {
    const parts = { cards: undefined as never, lifeOf: () => 'live' as const }
    // @ts-expect-error trees is a required port, so a caller cannot fall back to a reader that reads nothing
    const build = (): StalledSessions => new StalledSessions(undefined as never, () => new Date(), parts)
    expect(typeof build).toBe('function')
  })
})
