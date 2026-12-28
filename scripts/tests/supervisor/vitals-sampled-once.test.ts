import type * as ChildProcess from 'node:child_process'
import type { VitalsProbe } from '../../supervisor/host-vitals.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BOARD_ALARM } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { idleLoad, MachineSessions, machineVitalsWriter, VITALS_FRESH_MS } from '../../core/quality/machine-sessions.js'
import { HostGate } from '../../nodes/launch/host-gate.js'
import { HOST_HOT, HOST_THERMAL, hostThermal, THERMAL_ADAPTERS } from '../../ports/host-thermal.js'
import { MACHINE_PROBE, PROCESS_COUNT_MS, VitalsSampler } from '../../supervisor/host-vitals.js'
import { SUPERVISOR_BEAT_MS } from '../../supervisor/liveness-judge.js'
import { LivenessJudge, recordProcessHeartbeatOn } from '../bus/bound-supervisor.js'
import { busOnFakeStore, leaseHoldersOnFakeStore } from '../bus/bus-fake.js'
import { BUS_CONTRACT, LAUNCH_BUS } from '../bus/merge-bench.js'

const { openBus } = busOnFakeStore(DatabaseSync, Rejection)
const { events } = BUS_CONTRACT
const LEASE_HOLDER_BUS = leaseHoldersOnFakeStore(DatabaseSync, Rejection)
const recordProcessHeartbeat = (db: DatabaseSync, at: string, name: string, capacity: { queue: string, slots: number }): boolean => recordProcessHeartbeatOn(LEASE_HOLDER_BUS.heartbeats, db, at, name, capacity)
const host = vi.hoisted(() => ({ nowMs: 0, pressure: 0, spawns: [] as { program: string, at: number }[] }))

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof ChildProcess>()
  const outputs: Record<string, () => string> = {
    ps: () => '101\n102\n103\n',
    sysctl: () => '8000\n',
    notifyutil: () => `com.apple.system.thermalpressurelevel ${host.pressure}\n`,
  }
  const sampled = (command: string): string | null => {
    const output = outputs[command]
    if (output === undefined)
      return null
    host.spawns.push({ program: command, at: host.nowMs })
    return output()
  }
  return {
    ...actual,
    spawnSync: (command: string, ...rest: unknown[]) => {
      const stdout = sampled(command)
      return stdout === null ? (actual.spawnSync as (...args: unknown[]) => unknown)(command, ...rest) : { status: 0, stdout, stderr: '', pid: 0, output: [null, stdout, ''], signal: null }
    },
    execFileSync: (command: string, ...rest: unknown[]) => {
      const stdout = sampled(command)
      return stdout === null ? (actual.execFileSync as (...args: unknown[]) => unknown)(command, ...rest) : stdout
    },
  }
})

const NODES = ['node:launch', 'node:answer', 'node:review', 'node:merge', 'node:witness', 'node:update', 'node:close'] as const
const SAMPLED_PROGRAMS = ['ps', 'sysctl', 'notifyutil'] as const
const NODE_BEAT_MS = 5_000
const TICK_MS = 1_000

const roots: string[] = []
const buses: DatabaseSync[] = []

afterEach(() => {
  for (const db of buses.splice(0))
    db.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
  Object.assign(host, { nowMs: 0, pressure: 0, spawns: [] })
})

interface Bus {
  db: DatabaseSync
  machine: MachineSessions
  judge: LivenessJudge
}

const ts = (): string => new Date(host.nowMs).toISOString()

function machineProbe(): VitalsProbe {
  return { ...MACHINE_PROBE, load: () => ({ busy: 1, cores: 16 }), descriptors: () => 48, thermal: hostThermal('darwin', THERMAL_ADAPTERS, () => host.nowMs) }
}

function bus(): Bus {
  const root = mkdtempSync(path.join(tmpdir(), 'vitals-sampled-once-'))
  roots.push(root)
  const machineDir = path.join(root, 'machine')
  const db = openBus(path.join(root, 'bus.db'))
  buses.push(db)
  const sampler = new VitalsSampler(machineProbe(), () => host.nowMs, machineVitalsWriter(() => machineDir))
  return {
    db,
    machine: new MachineSessions(machineDir, () => false, 16, () => new Date(host.nowMs), idleLoad(16)),
    judge: new LivenessJudge(LEASE_HOLDER_BUS, db, () => host.nowMs, () => () => false, async () => [], undefined, () => sampler.sample()),
  }
}

function launchGate(made: Bus): HostGate {
  return new HostGate(LAUNCH_BUS.launches(made.db), made.machine, 'worker:launch:node-1', ts, HOST_THERMAL)
}

function spawnsOf(program: string): number[] {
  return host.spawns.filter(spawn => spawn.program === program).map(spawn => spawn.at)
}

function mostPerPeriod(program: string): number {
  const periods = new Map<number, number>()
  for (const at of spawnsOf(program)) {
    const period = Math.floor(at / SUPERVISOR_BEAT_MS)
    periods.set(period, (periods.get(period) ?? 0) + 1)
  }
  return Math.max(0, ...periods.values())
}

async function run(made: Bus, gate: HostGate, untilMs: number): Promise<void> {
  for (; host.nowMs < untilMs; host.nowMs += TICK_MS) {
    await made.judge.step()
    if (host.nowMs % NODE_BEAT_MS === 0) {
      for (const name of NODES)
        recordProcessHeartbeat(made.db, ts(), name, { queue: name, slots: 1 })
    }
    gate.blocks()
    gate.held()
    gate.waitLine()
  }
}

describe('host vitals are sampled once by the supervisor and read from the stored sample', () => {
  it('heartbeats of every node spawn no ps, sysctl or notifyutil', async () => {
    const made = bus()
    await made.judge.step()
    host.spawns.length = 0

    for (let round = 0; round < NODES.length; round += 1) {
      host.nowMs += NODE_BEAT_MS
      for (const name of NODES)
        recordProcessHeartbeat(made.db, ts(), name, { queue: name, slots: 1 })
    }

    expect(host.spawns).toEqual([])
    expect(made.machine.vitals()?.vitals).toMatchObject({ userProcesses: 3, maxProcPerUid: 8000, thermal: 'nominal' })
  })

  it('host vitals are spawned at most once per sampling period across the bus', async () => {
    const made = bus()
    const gate = launchGate(made)

    await run(made, gate, 2 * PROCESS_COUNT_MS)

    expect(SAMPLED_PROGRAMS.map(mostPerPeriod)).toEqual([1, 1, 1])
    expect(spawnsOf('notifyutil')).toHaveLength(2 * PROCESS_COUNT_MS / SUPERVISOR_BEAT_MS)
    expect(spawnsOf('ps')).toEqual([0, PROCESS_COUNT_MS])
    expect(spawnsOf('sysctl')).toEqual([0])

    host.pressure = 2
    const crossedFrom = host.nowMs
    await run(made, gate, crossedFrom + 4 * SUPERVISOR_BEAT_MS)

    expect(SAMPLED_PROGRAMS.map(mostPerPeriod)).toEqual([1, 1, 1])
    expect(spawnsOf('ps').filter(at => at >= crossedFrom)).toHaveLength(4)
    expect(spawnsOf('sysctl')).toEqual([0])
  })

  // eslint-disable-next-line test/prefer-lowercase-title
  it('HostGate pauses launches on heavy thermal read from the stored sample', async () => {
    const made = bus()
    host.pressure = 2
    await made.judge.step()
    host.spawns.length = 0
    const gate = launchGate(made)

    expect(gate.blocks()).toBe(true)
    expect(gate.held()).toContain(HOST_HOT)
    expect(gate.launchHost(() => 2).thermal.level()).toBe('heavy')
    expect(events(made.db, { types: [BOARD_ALARM] }).map(row => row.data?.reason)).toContain(HOST_HOT)
    expect(host.spawns).toEqual([])

    host.nowMs += VITALS_FRESH_MS + TICK_MS
    expect(gate.blocks()).toBe(false)
    expect(host.spawns).toEqual([])

    host.pressure = 0
    await made.judge.step()
    expect(gate.launchHost(() => 2).thermal.level()).toBe('nominal')
    expect(gate.blocks()).toBe(false)
  })
})
