import type { DatabaseSync } from 'node:sqlite'
import type { MachineLimitKey } from '../../../src/ui/limit-lore.js'
import type { ProcessExists } from '../../ports/session-liveness.js'
import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { isModelName, LIMIT_FILE_NAME, MACHINE_DIR_NAME_VARIABLE, machineDirOf } from '../../ports/machine-limit-file.js'
import { sessionGroupLives } from '../../ports/session-liveness.js'

export const MACHINE_DIR_VARIABLE = MACHINE_DIR_NAME_VARIABLE
export const MACHINE_LIMIT_FILE = LIMIT_FILE_NAME
export const MACHINE_SMOKE_FILE = 'smoke.json'
export const MACHINE_POLL_MS = 30_000
export const MACHINE_VITALS_FILE = 'vitals.json'
export const VITALS_FRESH_MS = 2 * 60_000
export const MACHINE_PROCESSES_FILE = 'processes.json'
export const PROCESSES_FRESH_MS = VITALS_FRESH_MS

export const CORES_PER_DEFAULT_SESSION = 4
export const DEFAULT_LOAD_PER_CORE = 1
const CLAIM_PREFIX = 'claim-'
const WAIT_PREFIX = 'wait-'
const RECORD_SUFFIX = '.json'
const KEY_LENGTH = 24

export type MachineRole = 'launch' | 'answer' | 'review'

export interface MachineClaimant {
  bus: string
  role: MachineRole
  cardId: number
  continues?: true
}

export interface MachineProcess {
  pid: number
  pgid?: number
  session?: string
}

export type MachineRecord = MachineClaimant & MachineProcess

export interface MachineWaiter extends MachineRecord {
  since: string
}

export interface LoadReading {
  busy: number
  cores: number
}

export interface MachineLoad {
  read: () => LoadReading
}

export const MEASURED_LOAD: MachineLoad = { read: () => ({ busy: os.loadavg()[0] ?? 0, cores: os.availableParallelism() }) }

export function idleLoad(cores: number): MachineLoad {
  return { read: () => ({ busy: 0, cores }) }
}

export interface MachineHold {
  live: number
  limit: number
  load?: LoadReading
  ahead?: readonly MachineClaimant[]
}

export interface MachineVitals {
  at: string
  vitals: Readonly<Record<string, unknown>>
}

export type MachineClaim = { kind: 'claimed' } | { kind: 'refused', hold: MachineHold }

const NEW_LAUNCH_RANK = 0
const CONTINUATION_RANK = 2
const RANK_OF_ROLE: Readonly<Record<MachineRole, number>> = { launch: NEW_LAUNCH_RANK, answer: 1, review: 1 }

function rankOf(claimant: MachineClaimant): number {
  return claimant.continues === true ? CONTINUATION_RANK : RANK_OF_ROLE[claimant.role]
}

export type SessionLive = (record: MachineRecord) => boolean

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T
  }
  catch {
    return null
  }
}

function writeAtomically(file: string, value: unknown): void {
  mkdirSync(path.dirname(file), { recursive: true })
  const staged = `${file}.${process.pid}.tmp`
  writeFileSync(staged, JSON.stringify(value))
  renameSync(staged, file)
}

function removeQuietly(file: string): void {
  try {
    rmSync(file, { force: true })
  }
  catch {}
}

export function defaultSessionLimit(cores: number): number {
  return Math.max(1, Math.floor(cores / CORES_PER_DEFAULT_SESSION))
}

export type LimitKey = MachineLimitKey

export type LimitValues = Partial<Record<LimitKey, number | string>>

export interface LimitFile { sessions?: unknown, loadPerCore?: unknown, workers?: unknown, quiet?: unknown, reviewModel?: unknown }

function limitFileAt(dir: string): LimitFile {
  const stored = readJson<unknown>(path.join(dir, MACHINE_LIMIT_FILE))
  return typeof stored === 'object' && stored !== null && !Array.isArray(stored) ? stored as LimitFile : {}
}

function quietOf(file: LimitFile): { quiet?: true } {
  return file.quiet === true ? { quiet: true } : {}
}

export function setMachineLimit(dir: string, sessions: number, loadPerCore?: number): void {
  writeAtomically(path.join(dir, MACHINE_LIMIT_FILE), { sessions, ...(loadPerCore === undefined ? {} : { loadPerCore }), ...quietOf(limitFileAt(dir)) })
}

export function machineQuiet(dir: string): boolean {
  return limitFileAt(dir).quiet === true
}

function positive(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

function wholeCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
}

const LIMIT_VALUE_HOLDS: Readonly<Record<LimitKey, (value: unknown) => value is number | string>> = {
  sessions: wholeCount,
  workers: wholeCount,
  loadPerCore: positive,
  reviewModel: isModelName,
}

export const LIMIT_KEYS = Object.keys(LIMIT_VALUE_HOLDS) as readonly LimitKey[]

export function holdsLimit(key: LimitKey, value: unknown): value is number | string {
  return LIMIT_VALUE_HOLDS[key](value)
}

export interface MachineLimits {
  present: boolean
  values: LimitValues
}

export function machineLimits(dir: string): MachineLimits {
  const file = readJson<unknown>(path.join(dir, MACHINE_LIMIT_FILE))
  const stored = typeof file === 'object' && file !== null && !Array.isArray(file) ? file as Record<LimitKey, unknown> : null
  if (stored === null)
    return { present: false, values: {} }
  return { present: true, values: Object.fromEntries(LIMIT_KEYS.flatMap(key => holdsLimit(key, stored[key]) ? [[key, stored[key]]] : [])) }
}

export function writeMachineLimits(dir: string, changes: LimitValues): void {
  writeAtomically(path.join(dir, MACHINE_LIMIT_FILE), { ...limitFileAt(dir), ...changes })
}

export class MachineSessions {
  constructor(private readonly dir: string, private readonly isLive: SessionLive, private readonly cores: number, private readonly now: () => Date = () => new Date(), private readonly load: MachineLoad = idleLoad(cores)) {}

  limit(): number {
    const sessions = this.limitFile()?.sessions
    return wholeCount(sessions) ? sessions : defaultSessionLimit(this.cores)
  }

  workers(): number | null {
    const workers = this.limitFile()?.workers
    return wholeCount(workers) ? workers : null
  }

  keepsSessions(): boolean {
    try {
      return statSync(this.dir).isDirectory()
    }
    catch {
      return false
    }
  }

  overload(): LoadReading | null {
    const loadPerCore = this.limitFile()?.loadPerCore
    const reading = this.load.read()
    return reading.busy >= reading.cores * (positive(loadPerCore) ? loadPerCore : DEFAULT_LOAD_PER_CORE) ? reading : null
  }

  live(): number {
    return this.liveClaims().length
  }

  held(claimant: MachineClaimant | null = null): MachineHold | null {
    const limit = this.limit()
    const live = this.live()
    const load = this.overload()
    if (load !== null)
      return { live, limit, load }
    return this.holdAt(live, limit, this.ahead(claimant))
  }

  free(): number {
    return this.overload() === null ? Math.max(0, this.limit() - this.live() - this.ahead(null).length) : 0
  }

  vitals(): MachineVitals | null {
    const stored = readJson<Partial<MachineVitals>>(path.join(this.dir, MACHINE_VITALS_FILE))
    if (stored === null || typeof stored.at !== 'string' || typeof stored.vitals !== 'object' || stored.vitals === null)
      return null
    const age = this.now().getTime() - Date.parse(stored.at)
    return age <= VITALS_FRESH_MS ? { at: stored.at, vitals: stored.vitals } : null
  }

  claim(claimant: MachineClaimant, pid: number = process.pid): MachineClaim {
    try {
      return this.claimRecorded(claimant, pid)
    }
    catch {
      return { kind: 'claimed' }
    }
  }

  started(claimant: MachineClaimant, session: MachineProcess): void {
    try {
      writeAtomically(this.fileOf(CLAIM_PREFIX, claimant), { ...claimant, pid: session.pid, pgid: session.pgid, session: session.session } satisfies MachineRecord)
      removeQuietly(this.fileOf(WAIT_PREFIX, claimant))
    }
    catch {}
  }

  release(claimant: MachineClaimant): void {
    removeQuietly(this.fileOf(CLAIM_PREFIX, claimant))
    removeQuietly(this.fileOf(WAIT_PREFIX, claimant))
  }

  waits(claimant: MachineClaimant, pid: number = process.pid): void {
    const file = this.fileOf(WAIT_PREFIX, claimant)
    if (readJson<MachineWaiter>(file) !== null)
      return
    try {
      writeAtomically(file, { ...claimant, pid, since: this.now().toISOString() } satisfies MachineWaiter)
    }
    catch {}
  }

  waiting(bus: string): MachineWaiter[] {
    return this.liveWaiters().filter(waiter => waiter.bus === bus)
  }

  private liveWaiters(): MachineWaiter[] {
    return this.records<MachineWaiter>(WAIT_PREFIX).filter(waiter => this.isLive({ bus: waiter.bus, role: waiter.role, cardId: waiter.cardId, pid: waiter.pid }))
  }

  private ahead(claimant: MachineClaimant | null): MachineClaimant[] {
    const [rank, own] = claimant === null ? [NEW_LAUNCH_RANK, null] : [rankOf(claimant), this.fileOf(WAIT_PREFIX, claimant)]
    return this.liveWaiters()
      .filter(waiter => rankOf(waiter) > rank && this.fileOf(WAIT_PREFIX, waiter) !== own)
      .map(({ bus, role, cardId, continues }) => ({ bus, role, cardId, ...(continues === true ? { continues } : {}) }))
  }

  private holdAt(live: number, limit: number, ahead: readonly MachineClaimant[]): MachineHold | null {
    if (live >= limit)
      return { live, limit }
    return live + ahead.length >= limit ? { live, limit, ahead } : null
  }

  private claimRecorded(claimant: MachineClaimant, pid: number): MachineClaim {
    const file = this.fileOf(CLAIM_PREFIX, claimant)
    const own = readJson<MachineRecord>(file)
    if (own !== null && this.isLive(own)) {
      removeQuietly(this.fileOf(WAIT_PREFIX, claimant))
      return { kind: 'claimed' }
    }
    this.sweep()
    const limit = this.limit()
    const before = this.live()
    const load = this.overload()
    if (load !== null)
      return { kind: 'refused', hold: { live: before, limit, load } }
    const hold = this.holdAt(before, limit, this.ahead(claimant))
    if (hold !== null)
      return { kind: 'refused', hold }
    writeAtomically(file, { ...claimant, pid } satisfies MachineRecord)
    const raced = this.holdAt(this.live() - 1, limit, this.ahead(claimant))
    if (raced !== null) {
      removeQuietly(file)
      return { kind: 'refused', hold: raced }
    }
    removeQuietly(this.fileOf(WAIT_PREFIX, claimant))
    return { kind: 'claimed' }
  }

  private limitFile(): LimitFile | null {
    return readJson<LimitFile>(path.join(this.dir, MACHINE_LIMIT_FILE))
  }

  private sweep(): void {
    for (const name of this.names(CLAIM_PREFIX)) {
      const record = readJson<MachineRecord>(path.join(this.dir, name))
      if (record !== null && !this.isLive(record))
        removeQuietly(path.join(this.dir, name))
    }
    for (const name of this.names(WAIT_PREFIX)) {
      const record = readJson<MachineRecord>(path.join(this.dir, name))
      if (record !== null && !this.isLive({ bus: record.bus, role: record.role, cardId: record.cardId, pid: record.pid }))
        removeQuietly(path.join(this.dir, name))
    }
  }

  private liveClaims(): MachineRecord[] {
    return this.records<MachineRecord>(CLAIM_PREFIX).filter(record => this.isLive(record))
  }

  private records<T>(prefix: string): T[] {
    return this.names(prefix).flatMap((name) => {
      const record = readJson<T>(path.join(this.dir, name))
      return record === null ? [] : [record]
    })
  }

  private names(prefix: string): string[] {
    try {
      return readdirSync(this.dir).filter(name => name.startsWith(prefix) && name.endsWith(RECORD_SUFFIX))
    }
    catch {
      return []
    }
  }

  private fileOf(prefix: string, claimant: MachineClaimant): string {
    const key = createHash('sha256').update(`${claimant.bus}\0${claimant.role}\0${claimant.cardId}`).digest('hex').slice(0, KEY_LENGTH)
    return path.join(this.dir, `${prefix}${key}${RECORD_SUFFIX}`)
  }
}

export function machineDir(env: NodeJS.ProcessEnv = process.env, home: string = os.homedir()): string {
  return machineDirOf(env, home)
}

export function machineFileOf(dir: string, name: string): unknown {
  return readJson<unknown>(path.join(dir, name))
}

export function machineSessions(exists: ProcessExists, env: NodeJS.ProcessEnv = process.env, home: string = os.homedir(), load: MachineLoad = MEASURED_LOAD): MachineSessions {
  return new MachineSessions(machineDir(env, home), sessionGroupLives(exists), os.availableParallelism(), () => new Date(), load)
}

export function machineVitalsWriter(dir: () => string = machineDir): (at: Date, vitals: object) => void {
  return (at, vitals) => {
    try {
      writeAtomically(path.join(dir(), MACHINE_VITALS_FILE), { at: at.toISOString(), vitals })
    }
    catch {}
  }
}

export function machineProcessesWriter(dir: () => string = machineDir): (at: Date, rows: readonly object[]) => void {
  return (at, rows) => {
    try {
      writeAtomically(path.join(dir(), MACHINE_PROCESSES_FILE), { at: at.toISOString(), rows })
    }
    catch {}
  }
}

export function machineProcesses(dir: () => string = machineDir): { read: () => unknown, freshMs: number } {
  return { read: () => readJson<unknown>(path.join(dir(), MACHINE_PROCESSES_FILE)), freshMs: PROCESSES_FRESH_MS }
}

export function busNameOf(busPath: string): string {
  try {
    return realpathSync(busPath)
  }
  catch {
    return path.resolve(busPath)
  }
}

export function busNameOfDb(db: DatabaseSync): string {
  const location = db.location()
  return location === null ? '' : busNameOf(location)
}

function waiterName(waiter: MachineClaimant): string {
  return `the ${waiter.continues === true ? 'continuation' : waiter.role} of #${waiter.cardId}`
}

export function machineHoldLine(hold: MachineHold): string {
  if (hold.load !== undefined)
    return `machine overloaded: load ${hold.load.busy.toFixed(1)} on ${hold.load.cores} cores across every process on this machine; the start waits in the queue until the load falls`
  if (hold.ahead !== undefined)
    return `machine session order: ${hold.live} of ${hold.limit} live sessions across every bus on this machine, and the free places go first to ${hold.ahead.map(waiterName).join(', ')}; the start waits until a place is left`
  return `machine session limit: ${hold.live} of ${hold.limit} live sessions across every bus on this machine; the start waits until one ends`
}

export interface MachineGate {
  start: (cardId: number, keep: () => boolean) => Promise<boolean>
  release: (cardId: number) => void
}

export interface MachineGateParts {
  machine: MachineSessions
  pause?: (ms: number) => Promise<unknown>
  say?: (line: string) => void
}

export function machineGate(bus: string, role: MachineRole, parts: MachineGateParts): MachineGate {
  const { machine } = parts
  const pause = parts.pause ?? sleep
  const say = parts.say ?? ((line: string) => console.error(line))
  const claimantOf = (cardId: number): MachineClaimant => ({ bus, role, cardId })
  const stillWanted = (keep: () => boolean): boolean => {
    try {
      return keep()
    }
    catch (error) {
      say(`the ${role} session could not read whether its task is still held, it goes on waiting: ${error instanceof Error ? error.message : String(error)}`)
      return true
    }
  }
  return {
    start: async (cardId, keep) => {
      const claimant = claimantOf(cardId)
      let told = ''
      for (;;) {
        const claim = machine.claim(claimant)
        if (claim.kind === 'claimed')
          return true
        machine.waits(claimant)
        const line = `#${cardId} ${role}: ${machineHoldLine(claim.hold)}`
        if (line !== told)
          say(line)
        told = line
        if (!stillWanted(keep)) {
          machine.release(claimant)
          return false
        }
        await pause(MACHINE_POLL_MS)
      }
    },
    release: cardId => machine.release(claimantOf(cardId)),
  }
}
