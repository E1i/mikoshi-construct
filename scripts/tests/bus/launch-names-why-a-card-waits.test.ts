import type { CardStart, CardStarter, QueuedCard } from '../../nodes/launch/launch-executor.js'
import type { IsolationReader } from '../../ports/isolation.js'
import type { Lease } from './bus-fake.js'
import type { MergeBench } from './merge-bench.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ownerMoveCommand } from '../../core/command-registry/owner-commands.js'
import { CARD_ADMITTED, CARD_DROPPED, CARD_FELL, CARD_STARTED, COMMAND_EXECUTED, POLICY_DENIED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { MachineSessions } from '../../core/quality/machine-sessions.js'
import { FALLS_BEFORE_CUT } from '../../nodes/launch/card-lives.js'
import { laneOverlapRecorder } from '../../nodes/launch/lane-assign.js'
import { launchCandidates } from '../../nodes/launch/launch-candidates.js'
import { LaunchExecutor } from '../../nodes/launch/launch-executor.js'
import { UNREAD_THERMAL } from '../../ports/host-thermal.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { busOnFakeStore } from './bus-fake.js'
import { cardTransitionsOnTheFake, eventsOf, LAUNCH_BUS, mergeBench } from './merge-bench.js'

const { appendEvent, leaseNext, queueTaskWithin } = busOnFakeStore(DatabaseSync, Rejection)

const CARD = 2326
const OTHER = 2327
const LANES = 4
const MACHINE_CORES = 16
const FELL_TWICE = 'fell twice: cut the task'
const NO_LONGER_QUEUED = 'no longer queued'
const sandboxed: IsolationReader = () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] })
const benches: MergeBench[] = []
const roots: string[] = []

afterEach(() => {
  vi.restoreAllMocks()
  for (const bench of benches.splice(0))
    bench.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

class RecordingStarter implements CardStarter {
  starts: QueuedCard[] = []
  start(card: QueuedCard): CardStart {
    this.starts.push(card)
    return { kind: 'started', card: { session: 's', worktree: `/trees/mc-${card.cardId}`, branch: `feat/card-${card.cardId}`, base: 'f'.repeat(40), pid: 4242, pgid: 4242 } }
  }

  stop(): void {}
}

function bench(): MergeBench {
  const made = mergeBench()
  benches.push(made)
  return made
}

function at(made: MergeBench): string {
  return made.clock.now().toISOString()
}

function admit(made: MergeBench, cardId: number): void {
  appendEvent(made.db, { ts: at(made), type: CARD_ADMITTED, actor: 'policy', cardId, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${cardId}`, payload: { lane: `lane-${cardId}`, decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${cardId}` }, legacy: false })
}

function fall(made: MergeBench, cardId: number, times = FALLS_BEFORE_CUT): void {
  for (let each = 1; each <= times; each += 1)
    appendEvent(made.db, { ts: at(made), type: CARD_FELL, actor: 'policy', cardId, pr: null, head: null, dedupeKey: `${CARD_FELL}:${cardId}:${each}`, payload: { kind: 'fault' }, legacy: false })
}

function drop(made: MergeBench, cardId: number): void {
  appendEvent(made.db, { ts: at(made), type: CARD_DROPPED, actor: 'policy', cardId, pr: null, head: null, dedupeKey: `${CARD_DROPPED}:${cardId}`, payload: {}, legacy: false })
}

function ownerLaunches(made: MergeBench, cardId: number): void {
  appendEvent(made.db, { ts: at(made), type: COMMAND_EXECUTED, actor: 'owner', cardId, pr: null, head: null, dedupeKey: `${COMMAND_EXECUTED}:launch:${cardId}`, payload: { command: ownerMoveCommand('launch', cardId), event_id: 1, ok: true }, legacy: false })
  queueTaskWithin(made.db, at(made), { queue: 'launch', cardId, generation: 'owner-1' })
}

function leased(made: MergeBench): Lease {
  return leaseNext(made.db, pullRequests(made.db), at(made), 'launch', 'worker:launch:w')!
}

function leasedBeforeItsFalls(made: MergeBench): Lease {
  admit(made, CARD)
  made.tick()
  queueTaskWithin(made.db, at(made), { queue: 'launch', cardId: CARD, generation: 'gen-1' })
  const lease = leased(made)
  fall(made, CARD)
  return lease
}

function launched(made: MergeBench, lease: Lease): { outcome: ReturnType<LaunchExecutor['launch']>, starter: RecordingStarter } {
  const starter = new RecordingStarter()
  const executor = new LaunchExecutor({ launches: LAUNCH_BUS.launches(made.db), env: {}, cards: cardTransitionsOnTheFake(), silentMs: SILENT_MS, starter, clock: made.clock.now, disk: () => ({ bavail: 1e9, bsize: 4096 }), isolation: sandboxed })
  return { outcome: executor.launch(lease), starter }
}

function skipLines(made: MergeBench): string[] {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  const root = mkdtempSync(path.join(tmpdir(), 'launch-names-'))
  roots.push(root)
  const machine = new MachineSessions(path.join(root, 'machine'), () => false, MACHINE_CORES)
  const launches = LAUNCH_BUS.launches(made.db)
  launchCandidates(launches, () => false, () => made.clock.now().getTime(), laneOverlapRecorder(launches, at(made), 'worker:launch:w'), [], () => LANES, machine, UNREAD_THERMAL)
  const lines = log.mock.calls.map(call => String(call[0]))
  log.mockRestore()
  return lines
}

describe('the launch names a card at its fall limit', () => {
  it('a launch denied at the fall limit names fell twice', () => {
    const made = bench()
    const lease = leasedBeforeItsFalls(made)
    made.tick()
    const { outcome, starter } = launched(made, lease)

    expect(outcome).toMatchObject({ kind: 'denied', denial: { reason: 'card_not_queued', detail: expect.stringContaining(FELL_TWICE) } })
    expect(outcome.kind === 'denied' && outcome.denial.detail).not.toContain(NO_LONGER_QUEUED)
    expect(starter.starts).toEqual([])
    expect(eventsOf(made.db, POLICY_DENIED)).toMatchObject([{ command: 'launch', detail: expect.stringContaining(FELL_TWICE) }])
  })

  it('a dropped card that fell twice is no longer queued, and its denial asks for no cut', () => {
    const made = bench()
    const lease = leasedBeforeItsFalls(made)
    drop(made, CARD)
    made.tick()
    const { outcome } = launched(made, lease)

    expect(outcome).toMatchObject({ kind: 'denied', denial: { reason: 'card_not_queued', detail: expect.stringContaining(NO_LONGER_QUEUED) } })
  })

  it('the owner\'s launch of a card at its fall limit is denied with the same reason and starts nothing', () => {
    const made = bench()
    admit(made, CARD)
    fall(made, CARD)
    made.tick()
    ownerLaunches(made, CARD)
    const { outcome, starter } = launched(made, leased(made))

    expect(outcome).toMatchObject({ kind: 'denied', denial: { detail: expect.stringContaining(FELL_TWICE) } })
    expect(starter.starts).toEqual([])
    expect(eventsOf(made.db, CARD_STARTED)).toEqual([])
  })

  it('a queued card at its fall limit gets a skip line naming fell twice, and a card that fell once does not', () => {
    const made = bench()
    admit(made, CARD)
    admit(made, OTHER)
    fall(made, CARD)
    fall(made, OTHER, FALLS_BEFORE_CUT - 1)
    made.tick()
    const skips = skipLines(made)

    expect(skips.filter(line => line.includes(`#${CARD}:`))).toEqual([expect.stringContaining(FELL_TWICE)])
    expect(skips.filter(line => line.includes(`#${OTHER}:`) && line.includes(FELL_TWICE))).toEqual([])
  })
})
