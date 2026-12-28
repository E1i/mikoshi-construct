import type { Programs } from '../ports/child-process.js'
import type { LastHostFailures } from '../ports/host-fault.js'
import type { HostThermal, ThermalLevel } from '../ports/host-thermal.js'
import { readdirSync } from 'node:fs'
import os from 'node:os'
import process from 'node:process'
import { processPrograms } from '../ports/child-process.js'
import { HOST_FAILURES } from '../ports/host-fault.js'
import { MACHINE_THERMAL } from '../ports/host-thermal.js'
import { userProcessCount } from '../ports/process-table.js'

export interface HostVitals {
  userProcesses: number | null
  maxProcPerUid: number | null
  loadPerCore: number
  descriptors: number | null
  failures: LastHostFailures
  thermal: ThermalLevel
}

export interface VitalsProbe {
  userProcesses: () => number | null
  maxProcPerUid: () => number | null
  load: () => { busy: number, cores: number }
  descriptors: () => number | null
  failures: () => LastHostFailures
  thermal: HostThermal
}

export const VITAL_LINES = { processShare: 0.8, loadPerCore: 1.5, descriptors: 4096 } as const

export type Vital = 'user-processes' | 'load-per-core' | 'descriptors' | 'thermal'

const COMMAND_TIMEOUT_MS = 2_000
const OWN_DESCRIPTORS = '/dev/fd'

function commandNumber(programs: Programs, command: string, args: string[]): number | null {
  const run = programs.run(command, args, { timeoutMs: COMMAND_TIMEOUT_MS, errors: 'dropped' })
  const value = Number.parseInt(run.output, 10)
  return run.exitCode === 0 && Number.isFinite(value) ? value : null
}

function processesOfUser(): number | null {
  const uid = process.getuid?.()
  if (uid === undefined)
    return null
  return userProcessCount(uid)
}

function ownDescriptors(): number | null {
  try {
    return readdirSync(OWN_DESCRIPTORS).length
  }
  catch {
    return null
  }
}

export function machineProbe(programs: Programs = processPrograms): VitalsProbe {
  return {
    userProcesses: processesOfUser,
    maxProcPerUid: () => commandNumber(programs, 'sysctl', ['-n', 'kern.maxprocperuid']),
    load: () => ({ busy: os.loadavg()[0] ?? 0, cores: os.availableParallelism() }),
    descriptors: ownDescriptors,
    failures: () => HOST_FAILURES.last(),
    thermal: MACHINE_THERMAL,
  }
}

export const MACHINE_PROBE: VitalsProbe = machineProbe()

export const PROCESS_COUNT_MS = 5 * 60_000

export type VitalsStore = (at: Date, vitals: HostVitals) => void

interface ProcessCount {
  count: number | null
  at: number
}

const UNREAD = Symbol('unread')

export class VitalsSampler {
  private maxProcPerUid: number | null | typeof UNREAD = UNREAD
  private processes: ProcessCount | null = null

  constructor(private readonly probe: VitalsProbe, private readonly now: () => number, private readonly store: VitalsStore = () => {}) {}

  sample(): HostVitals {
    const at = this.now()
    const load = this.probe.load()
    const loadPerCore = load.cores > 0 ? load.busy / load.cores : 0
    const thermal = this.probe.thermal.level()
    const vitals: HostVitals = {
      userProcesses: this.userProcesses(at, loadPerCore >= VITAL_LINES.loadPerCore || thermal === 'heavy'),
      maxProcPerUid: this.maxProcessesPerUser(),
      loadPerCore,
      descriptors: this.probe.descriptors(),
      failures: this.probe.failures(),
      thermal,
    }
    this.store(new Date(at), vitals)
    return vitals
  }

  private maxProcessesPerUser(): number | null {
    if (this.maxProcPerUid === UNREAD)
      this.maxProcPerUid = this.probe.maxProcPerUid()
    return this.maxProcPerUid
  }

  private userProcesses(at: number, crossed: boolean): number | null {
    if (this.processes !== null && !crossed && at - this.processes.at < PROCESS_COUNT_MS)
      return this.processes.count
    this.processes = { count: this.probe.userProcesses(), at }
    return this.processes.count
  }
}

export function sampleVitals(probe: VitalsProbe, now: () => number): HostVitals {
  return new VitalsSampler(probe, now).sample()
}

export function crossedVitals(vitals: HostVitals): Vital[] {
  const crossed: Vital[] = []
  if (vitals.userProcesses !== null && vitals.maxProcPerUid !== null && vitals.userProcesses >= vitals.maxProcPerUid * VITAL_LINES.processShare)
    crossed.push('user-processes')
  if (vitals.loadPerCore >= VITAL_LINES.loadPerCore)
    crossed.push('load-per-core')
  if (vitals.descriptors !== null && vitals.descriptors >= VITAL_LINES.descriptors)
    crossed.push('descriptors')
  if (vitals.thermal === 'heavy')
    crossed.push('thermal')
  return crossed
}

function vitalLine(vital: Vital, vitals: HostVitals): string {
  switch (vital) {
    case 'user-processes':
      return `user processes ${vitals.userProcesses} of kern.maxprocperuid ${vitals.maxProcPerUid} (line ${VITAL_LINES.processShare * 100}%)`
    case 'load-per-core':
      return `load per core ${vitals.loadPerCore.toFixed(2)} (line ${VITAL_LINES.loadPerCore})`
    case 'descriptors':
      return `open descriptors of the bus process ${vitals.descriptors} (line ${VITAL_LINES.descriptors})`
    case 'thermal':
      return `thermal pressure ${vitals.thermal}`
  }
}

export function hostDegradedCause(vitals: HostVitals): string | null {
  const crossed = crossedVitals(vitals)
  return crossed.length === 0 ? null : `the host crossed its line on ${crossed.map(vital => vitalLine(vital, vitals)).join('; ')}`
}
