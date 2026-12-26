import type { StartedCard } from '../../../nodes/launch/launch-executor.js'
import type { ProcessTable } from '../../../nodes/restart/chain-process.js'
import type { ThermalLevel } from '../../../ports/host-thermal.js'
import type { MergeBench } from '../../bus/merge-bench.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../../src/card/text-sha.js'
import { BOARD_ALARM, CARD_ADMITTED, CARD_CONTINUED, CARD_PULSE, CARD_SESSION_ENDED, CARD_STARTED, CARD_STOPPED, COMMAND_EXECUTED } from '../../../core/events.js'
import { MachineSessions } from '../../../core/machine-sessions.js'
import { ownerMoveCommand } from '../../../core/owner-commands.js'
import { Rejection } from '../../../core/stored-event.js'
import { HOST_OVERLOADED } from '../../../nodes/launch/host-gate.js'
import { LaunchDuty, PULSE_MINUTES } from '../../../nodes/launch/launch-worker.js'
import { OUTLIVED_STOP_CAUSE, STOP_GRACE_MS } from '../../../nodes/launch/session-stops.js'
import { DISK_FLOOR_BYTES } from '../../../ports/disk.js'
import { HOST_HOT } from '../../../ports/host-thermal.js'
import { SILENT_MS } from '../../../supervisor/liveness-sites.js'
import { busOnFakeStore, LaunchNodeOnFakeStore } from '../../bus/bus-fake.js'
import { eventsOf, LAUNCH_BUS, mergeBench, projectionsOnTheFake } from '../../bus/merge-bench.js'

const LAUNCH_ON_THE_FAKE = { rejection: Rejection, bus: LAUNCH_BUS, duty: LaunchDuty }
const { appendEvent, reduce } = busOnFakeStore(DatabaseSync, Rejection)

const CARD = 248
const SESSION = 's-248'
const PID = 24039
const CORES = 4
const OVERLOAD = 100
const MINUTE = 60_000

interface HostState { busy?: number, thermal?: ThermalLevel, survivesTheSignal?: boolean, process?: 'live' | 'gone' }

class Host {
  readonly bench: MergeBench = mergeBench()
  readonly killed: number[] = []
  readonly root = mkdtempSync(path.join(tmpdir(), 'held-host-'))
  live: boolean
  survives: boolean
  private late = 0
  private readonly node: LaunchNodeOnFakeStore

  constructor({ busy = 0, thermal = 'nominal', survivesTheSignal = false, process = 'live' }: HostState) {
    this.live = process === 'live'
    this.survives = survivesTheSignal
    const text = `card: #${CARD} card-${CARD} [implement/construct/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-${CARD}\ntouches: src/shared.ts\ncontinue: auto\nwho: shift\n\nDo the thing.\n`
    this.record(CARD_ADMITTED, { card: `#${CARD}`, lane: 'lane-1', decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${CARD}`, text, textSha: textSha(text) })
    this.record(CARD_STARTED, { session: SESSION, worktree: `/trees/mc-${CARD}`, branch: `feat/card-${CARD}`, base: 'f'.repeat(40), pid: PID, pgid: PID, contour: 'cheap' })
    const refuse = (): never => {
      throw new Error('a held host starts no session')
    }
    const processes: ProcessTable = { commandLine: () => this.live ? `session ${SESSION}` : null, signalGroup: () => {} }
    const stop = (card: StartedCard): void => {
      this.killed.push(card.pid)
      this.live = this.survives
    }
    this.node = new LaunchNodeOnFakeStore(LAUNCH_ON_THE_FAKE, {
      silentMs: SILENT_MS,
      db: this.bench.db,
      starter: { start: refuse, stop },
      continuer: { continueFrom: refuse },
      clock: () => this.now(),
      session: 'node-1',
      mode: 'live',
      env: {},
      processes,
      pidAlive: () => this.live,
      collected: () => null,
      handedOff: () => true,
      resulted: () => true,
      machine: new MachineSessions(path.join(this.root, 'machine'), () => false, CORES, () => this.now(), { read: () => ({ busy, cores: CORES }) }),
      thermal: { level: () => thermal },
      disk: () => ({ bavail: 1, bsize: DISK_FLOOR_BYTES }),
      isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }),
    })
  }

  private now(): Date {
    return new Date(this.bench.clock.now().getTime() + this.late)
  }

  private record(type: string, payload: Record<string, unknown>): void {
    appendEvent(this.bench.db, { ts: this.now().toISOString(), type, actor: 'worker:launch:node-1', cardId: CARD, pr: null, head: null, dedupeKey: `${type}:${CARD}:held-host`, payload, legacy: false })
    reduce(this.bench.db, 'pending', projectionsOnTheFake())
  }

  ownerStops(): this {
    this.record(COMMAND_EXECUTED, { command: ownerMoveCommand('stop', CARD) })
    return this
  }

  later(ms: number): this {
    this.late += ms
    return this
  }

  pass(): number[] {
    const stopped = this.node.stopOverdue()
    reduce(this.bench.db, 'pending', projectionsOnTheFake())
    return stopped
  }

  events(type: string): unknown[] {
    return eventsOf(this.bench.db, type)
  }

  alarmsOf(reason: string): unknown[] {
    return eventsOf(this.bench.db, BOARD_ALARM).filter(alarm => alarm.reason === reason)
  }

  close(): void {
    this.bench.close()
    rmSync(this.root, { recursive: true, force: true })
  }
}

const hosts: Host[] = []

function hostWith(state: HostState): Host {
  const host = new Host(state)
  hosts.push(host)
  return host
}

afterEach(() => {
  for (const host of hosts.splice(0))
    host.close()
})

describe('a held host holds new starts only', () => {
  it('an owner stop on a live session is executed while the host is overloaded', () => {
    const host = hostWith({ busy: OVERLOAD }).ownerStops()

    expect(host.pass()).toEqual([CARD])

    expect(host.killed).toEqual([PID])
    expect(host.events(CARD_STOPPED)).toEqual([expect.objectContaining({ detail: expect.stringContaining(`the owner stopped card #${CARD}`) })])
  })

  it('an owner stop on a live session is executed while the host is hot', () => {
    const host = hostWith({ thermal: 'heavy' }).ownerStops()

    expect(host.pass()).toEqual([CARD])

    expect(host.killed).toEqual([PID])
    expect(host.alarmsOf(HOST_HOT)).toHaveLength(1)
  })

  it('an owner stop ends a gone session while the host is overloaded', () => {
    const host = hostWith({ busy: OVERLOAD, process: 'gone' }).ownerStops()

    expect(host.pass()).toEqual([CARD])

    expect(host.killed).toEqual([])
    expect(host.events(CARD_SESSION_ENDED)).toEqual([expect.objectContaining({ session: SESSION, stopped: false })])
  })

  it('a live session keeps its pulse while the host is overloaded', () => {
    const host = hostWith({ busy: OVERLOAD }).later(PULSE_MINUTES * MINUTE)

    expect(host.pass()).toEqual([])

    expect(host.events(CARD_PULSE)).toEqual([expect.objectContaining({ session: SESSION })])
    expect(host.killed).toEqual([])
  })

  it('a session that ended with a handoff is not continued until the hold ends', () => {
    for (const held of [{ busy: OVERLOAD }, { thermal: 'heavy' as const }]) {
      const host = hostWith({ ...held, process: 'gone' })

      expect(host.pass()).toEqual([])

      expect(host.events(CARD_CONTINUED)).toEqual([])
      expect(host.events(CARD_STOPPED)).toEqual([])
    }
  })

  it('an overload hold raises one alarm that names the load', () => {
    const host = hostWith({ busy: OVERLOAD })

    host.pass()
    host.pass()

    expect(host.events(BOARD_ALARM)).toEqual([{ reason: HOST_OVERLOADED, cause: 'load', detail: expect.stringContaining(`load ${OVERLOAD.toFixed(1)} on ${CORES} cores`) }])
  })

  it('a host under no load raises no overload alarm', () => {
    const host = hostWith({})

    host.pass()

    expect(host.events(BOARD_ALARM)).toEqual([])
  })
})

describe('a stop signal the process outlives', () => {
  it('a session that outlives its stop signal raises one alarm', () => {
    const host = hostWith({ survivesTheSignal: true }).ownerStops()

    expect(host.pass()).toEqual([])
    expect(host.later(STOP_GRACE_MS - 1).pass()).toEqual([])
    expect(host.alarmsOf(OUTLIVED_STOP_CAUSE)).toEqual([])

    expect(host.later(1).pass()).toEqual([])
    expect(host.later(STOP_GRACE_MS).pass()).toEqual([])

    expect(host.alarmsOf(OUTLIVED_STOP_CAUSE)).toEqual([expect.objectContaining({ detail: expect.stringContaining(`card #${CARD} session ${SESSION} still runs (pid ${PID}`) })])
    expect(host.events(CARD_STOPPED)).toEqual([])
    expect(host.killed).toHaveLength(4)
  })

  it('a session that ends after its signal is stopped on the next pass with no alarm of an outlived stop', () => {
    const host = hostWith({ survivesTheSignal: true }).ownerStops()
    host.pass()
    host.live = false

    expect(host.later(STOP_GRACE_MS).pass()).toEqual([CARD])

    expect(host.alarmsOf(OUTLIVED_STOP_CAUSE)).toEqual([])
    expect(host.events(CARD_STOPPED)).toHaveLength(1)
  })
})
