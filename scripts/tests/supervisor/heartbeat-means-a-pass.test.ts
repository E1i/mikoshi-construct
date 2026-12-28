import type { Lease, NodeStep, QueuedTask } from '../bus/bus-fake.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BOARD_ALARM, PROCESS_JUDGED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { CHECK_MS, TICK_MS } from '../../core/session/cadence.js'
import { PASSES_STOPPED, RESTART_RETRY_MS } from '../../supervisor/liveness-judge.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { lastProcessBeatsOn, LivenessJudge, recordProcessHeartbeatOn } from '../bus/bound-supervisor.js'
import { busOnFakeStore, leaseHoldersOnFakeStore, NodeOnFakeStore, nodeSupplyOnFakeStore } from '../bus/bus-fake.js'
import { BUS_CONTRACT, cardTransitionsOnTheFake } from '../bus/merge-bench.js'

const { openBus } = busOnFakeStore(DatabaseSync, Rejection)
const { events } = BUS_CONTRACT
const LEASE_HOLDER_BUS = leaseHoldersOnFakeStore(DatabaseSync, Rejection)
const SUPPLY = nodeSupplyOnFakeStore(cardTransitionsOnTheFake(), pullRequests)
const START = Date.parse('2026-12-15T10:00:00.000Z')
const NODE = 'bus:merge'

class PassingNode extends NodeOnFakeStore {
  passesFail = false
  passTakesMs = 0

  constructor(private readonly bench: Bench) {
    super('merge', { rejection: Rejection, silentMs: SILENT_MS, db: bench.db, clock: () => new Date(bench.nowMs), session: 'passes', mode: 'live', env: {}, supply: SUPPLY })
  }

  protected candidates(): QueuedTask[] {
    this.bench.nowMs += this.passTakesMs
    return []
  }

  protected override passDuty(): void {
    if (this.passesFail)
      throw new Error('database is locked')
  }

  protected handle(lease: Lease): NodeStep {
    return { kind: 'done', taskKey: lease.taskKey }
  }
}

class Bench {
  nowMs = START
  expected = true
  restartStartsANewLife = false
  readonly restarted: string[] = []
  readonly restartedAtMs: number[] = []
  readonly db: DatabaseSync
  readonly node: PassingNode
  readonly judge: LivenessJudge
  private life = new AbortController()
  private readonly root = mkdtempSync(path.join(tmpdir(), 'heartbeat-means-a-pass-'))

  constructor() {
    this.db = openBus(path.join(this.root, 'bus.db'))
    this.node = new PassingNode(this)
    this.judge = new LivenessJudge(LEASE_HOLDER_BUS, this.db, () => this.nowMs, () => name => this.expected && name === NODE, async (name) => {
      this.restarted.push(name)
      this.restartedAtMs.push(this.nowMs)
      if (this.restartStartsANewLife)
        this.life.abort()
      return []
    })
  }

  async runFor(ms: number, pauseMs = CHECK_MS): Promise<void> {
    const end = this.nowMs + ms
    const controller = new AbortController()
    this.life = controller
    await this.node.run({ signal: controller.signal, pause: async () => {
      await this.judge.step()
      this.nowMs += pauseMs
      if (this.nowMs > end)
        controller.abort()
    } })
  }

  async runLivesFor(ms: number): Promise<void> {
    const end = this.nowMs + ms
    this.restartStartsANewLife = true
    while (this.nowMs <= end)
      await this.runFor(end - this.nowMs)
  }

  async beats(atMs: number, completedPassMs?: number): Promise<void> {
    this.nowMs = START + atMs
    recordProcessHeartbeatOn(LEASE_HOLDER_BUS.heartbeats, this.db, new Date(this.nowMs).toISOString(), NODE, { queue: 'merge', slots: 1, ...(completedPassMs === undefined ? {} : { completed_pass: new Date(START + completedPassMs).toISOString() }) })
    await this.judge.step()
  }

  alarms(): unknown[] {
    return events(this.db, { types: [BOARD_ALARM] }).map(row => row.data)
  }

  close(): void {
    this.db.close()
    rmSync(this.root, { recursive: true, force: true })
  }
}

let bench: Bench

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  bench = new Bench()
})

afterEach(() => {
  vi.restoreAllMocks()
  bench.close()
})

describe('a node heartbeat means that its passes complete', () => {
  it('a node that beats without a completed pass for longer than one tick is alarmed and restarted', async () => {
    bench.node.passesFail = true
    await bench.runFor(4 * TICK_MS)

    expect(bench.restarted).toEqual([NODE])
    expect(bench.alarms()).toEqual([{ reason: PASSES_STOPPED, worker: NODE, detail: expect.stringContaining(`has completed no pass since ${new Date(START).toISOString()}`) }])
    expect(events(bench.db, { types: [PROCESS_JUDGED] })).toEqual([])
  })

  it('a node that beats and completes its passes is left running', async () => {
    await bench.runFor(4 * TICK_MS)

    const [beat] = lastProcessBeatsOn(LEASE_HOLDER_BUS.heartbeats, bench.db).filter(each => each.process === NODE)
    expect(beat).toMatchObject({ completedPass: new Date(Date.parse(beat!.ts) - CHECK_MS).toISOString() })
    expect([bench.restarted, bench.alarms()]).toEqual([[], []])
  })

  it('a node whose passes each last longer than a tick, or whose host slept, is left running', async () => {
    bench.node.passTakesMs = 3 * TICK_MS
    await bench.runFor(20 * TICK_MS)
    bench.node.passTakesMs = 1
    await bench.runFor(9 * TICK_MS, 3 * TICK_MS)

    expect([bench.restarted, bench.alarms()]).toEqual([[], []])
  })

  it('a beat that carries no completed pass is judged by its age alone', async () => {
    for (const tick of [0, 1, 2, 3])
      await bench.beats(tick * TICK_MS)

    expect([bench.restarted, bench.alarms()]).toEqual([[], []])
  })

  it('a completed pass exactly one tick old is not yet overdue, and one older is', async () => {
    await bench.beats(1, 0)
    await bench.beats(TICK_MS, 0)
    expect(bench.restarted).toEqual([])

    await bench.beats(TICK_MS + 1, 0)
    expect(bench.restarted).toEqual([NODE])
  })

  it('a node that is switched off is neither alarmed nor restarted', async () => {
    bench.expected = false
    await bench.beats(1, 0)
    await bench.beats(2 * TICK_MS, 0)

    expect([bench.restarted, bench.alarms()]).toEqual([[], []])
  })

  it('a stop that outlives its restart is restarted again after the retry time under the same alarm', async () => {
    await bench.beats(1, 0)
    await bench.beats(2 * TICK_MS, 0)
    await bench.beats(2 * TICK_MS + RESTART_RETRY_MS, 0)
    expect(bench.restarted).toEqual([NODE, NODE])
    expect(bench.alarms()).toHaveLength(1)
  })

  it('a restarted node that still completes no pass is restarted only after the retry time and under its first alarm', async () => {
    bench.node.passesFail = true
    await bench.runLivesFor(6 * RESTART_RETRY_MS)

    const gaps = bench.restartedAtMs.slice(1).map((at, index) => at - bench.restartedAtMs[index]!)
    expect(gaps.length).toBeGreaterThanOrEqual(3)
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(RESTART_RETRY_MS)
    expect(bench.alarms()).toEqual([{ reason: PASSES_STOPPED, worker: NODE, detail: expect.stringContaining(`has completed no pass since ${new Date(START).toISOString()}`) }])
  })

  it('a restarted node that completes a pass and then stops again is alarmed anew and restarted at once', async () => {
    await bench.beats(1, 0)
    await bench.beats(2 * TICK_MS, 0)
    expect(bench.restarted).toEqual([NODE])

    const started = 2 * TICK_MS + 1
    const passed = started + 1
    await bench.beats(started, started)
    await bench.beats(passed + 1, passed)
    await bench.beats(passed + TICK_MS + 1, passed)
    expect(bench.restarted).toEqual([NODE, NODE])
    expect(bench.alarms()).toHaveLength(2)
  })
})
