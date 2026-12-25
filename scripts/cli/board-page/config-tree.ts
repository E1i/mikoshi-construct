import type { ConfigTreeWords } from '../../../src/ui/limit-lore.js'
import type { LimitKey, LimitValues, MachineClaimant, MachineLimits } from '../../core/machine-sessions.js'
import type { ProcessStarts } from '../../quality/lock.js'
import { readdirSync, statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { LIMIT_WRITER_COMMAND, MACHINE_LIMIT_FLAGS } from '../../../src/ui/limit-lore.js'
import { MACHINE_LIMIT_CHANGED } from '../../core/events.js'
import { CORES_PER_DEFAULT_SESSION, DEFAULT_LOAD_PER_CORE, defaultSessionLimit, LIMIT_KEYS, MACHINE_LIMIT_FILE, machineDir, machineFileOf, machineLimits, machineProcesses, MachineSessions, MEASURED_LOAD } from '../../core/machine-sessions.js'
import { StoredProcessTable } from '../../ports/process-table.js'
import { sessionLiveness } from '../../ports/session-liveness.js'
import { REVIEW_MODEL_VARIABLE } from '../../ports/session.js'
import { budgetDirs, grantedWorkers, startsIn, writtenBeforeStart } from '../../quality/lock.js'
import { escaped } from './session-card.js'

export interface LimitChangeRow {
  id: number
  at: string
  who: string
  key: string
  was: unknown
  became: unknown
}

export interface ReviewOverride {
  variable: string
  model: string
}

export interface ConfigNow {
  cores: number
  live: number | null
  busy: number | null
  load: number | null
  override: ReviewOverride | null
}

export type LimitChangesAfter = (watermark: number) => readonly LimitChangeRow[]

export interface ConfigSources {
  mtime: () => number | null
  limits: () => MachineLimits
  now: () => ConfigNow
}

export interface ConfigReading {
  present: boolean
  values: LimitValues
  changes: readonly LimitChangeRow[]
  now: ConfigNow
}

export const CONFIG_COMMAND = 'data-config-command'
const ABSENT: MachineLimits = { present: false, values: {} }
const NO_VALUE = '—'
const MODEL_PLACEHOLDER = '<model>'
const LOAD_DIGITS = 1
const CLAIM_FILE = /^claim-.*\.json$/
const CLOCK = /T(\d{2}:\d{2})/
const LIMIT_CHANGE_FIELDS = ['who', 'key', 'was', 'became'] as const
const NO_CHANGES: LimitChangesAfter = () => []

export class ConfigTreeReader {
  private seen: number | null | undefined
  private limits: MachineLimits = ABSENT
  private watermark = 0
  private changes: readonly LimitChangeRow[] = []

  constructor(private readonly sources: ConfigSources) {}

  read(changesAfter: LimitChangesAfter = NO_CHANGES): ConfigReading {
    const mtime = this.sources.mtime()
    if (mtime !== this.seen) {
      this.seen = mtime
      this.limits = mtime === null ? ABSENT : this.sources.limits()
    }
    const fresh = changesAfter(this.watermark)
    if (fresh.length > 0) {
      this.changes = [...this.changes, ...fresh]
      this.watermark = Math.max(this.watermark, ...fresh.map(row => row.id))
    }
    return { ...this.limits, changes: this.changes, now: this.sources.now() }
  }
}

function mtimeOf(file: string): number | null {
  try {
    return statSync(file).mtimeMs
  }
  catch {
    return null
  }
}

export function reviewOverrideOf(env: NodeJS.ProcessEnv): ReviewOverride | null {
  const model = env[REVIEW_MODEL_VARIABLE]?.trim()
  return model === undefined || model === '' ? null : { variable: REVIEW_MODEL_VARIABLE, model }
}

export type RecordedStarts = ProcessStarts | null

export function supervisorRecorded(dir: string, table: StoredProcessTable = new StoredProcessTable(machineProcesses(() => dir))): RecordedStarts {
  return startsIn(table.snapshot())
}

function claimantKey({ bus, role, cardId }: MachineClaimant): string {
  return JSON.stringify([bus, role, cardId])
}

function claimFiles(dir: string): ReadonlyMap<string, string> {
  try {
    return new Map(readdirSync(dir).filter(name => CLAIM_FILE.test(name)).flatMap((name) => {
      const claim = machineFileOf(dir, name) as MachineClaimant | null
      return claim === null ? [] : [[claimantKey(claim), path.join(dir, name)] as const]
    }))
  }
  catch {
    return new Map()
  }
}

function claimedBeforeStart(file: string | undefined, start: string | null | undefined): boolean {
  return file !== undefined && typeof start === 'string' && writtenBeforeStart(file, start)
}

export function liveBySupervisor(dir: string, cores: number, recorded: RecordedStarts = supervisorRecorded(dir)): number | null {
  if (recorded === null)
    return null
  const files = claimFiles(dir)
  return new MachineSessions(dir, claim => sessionLiveness(pid => recorded.has(pid) && !claimedBeforeStart(files.get(claimantKey(claim)), recorded.get(pid)))(claim), cores).live()
}

export function busyBySupervisor(reads: readonly string[], recorded: RecordedStarts): number | null {
  return recorded === null ? null : grantedWorkers(reads, recorded)
}

export function measuredNow(dir: string, env: NodeJS.ProcessEnv = process.env): () => ConfigNow {
  return () => {
    const cores = os.availableParallelism()
    const load = MEASURED_LOAD.read()
    const recorded = supervisorRecorded(dir)
    return { cores, live: liveBySupervisor(dir, cores, recorded), busy: busyBySupervisor(budgetDirs(env), recorded), load: load.busy, override: reviewOverrideOf(env) }
  }
}

export function limitFileSources(dir: string, now: ConfigSources['now'] = measuredNow(dir)): ConfigSources {
  return { mtime: () => mtimeOf(path.join(dir, MACHINE_LIMIT_FILE)), limits: () => machineLimits(dir), now }
}

export interface LimitEventRow {
  id: number
  ts: string | null
  fields: { readonly [K in typeof LIMIT_CHANGE_FIELDS[number]]?: unknown }
}

export type LimitEventsFrom = (from: number, type: typeof MACHINE_LIMIT_CHANGED, fields: typeof LIMIT_CHANGE_FIELDS) => readonly LimitEventRow[]

export function busLimitChanges(eventsFrom: LimitEventsFrom): LimitChangesAfter {
  return watermark => eventsFrom(watermark + 1, MACHINE_LIMIT_CHANGED, LIMIT_CHANGE_FIELDS).map(row => ({
    id: row.id,
    at: row.ts ?? '',
    who: String(row.fields.who ?? ''),
    key: String(row.fields.key ?? ''),
    was: row.fields.was ?? null,
    became: row.fields.became ?? null,
  }))
}

const readers = new Map<string, ConfigTreeReader>()

export function machineConfig(dir: string = machineDir(), changesAfter: LimitChangesAfter = NO_CHANGES): ConfigReading {
  const reader = readers.get(dir) ?? new ConfigTreeReader(limitFileSources(dir))
  readers.set(dir, reader)
  return reader.read(changesAfter)
}

interface ConfigRow {
  key: LimitKey
  value: string
  why: string
  byDefault: boolean
  command: string
}

function rowOf(key: LimitKey, value: string, why: string, byDefault: boolean, commandValue: string = value): ConfigRow {
  return { key, value, why, byDefault, command: `${LIMIT_WRITER_COMMAND} --${MACHINE_LIMIT_FLAGS[key]} ${commandValue}` }
}

const ROW_OF: Readonly<Record<LimitKey, (reading: ConfigReading, words: ConfigTreeWords) => ConfigRow>> = {
  sessions: (reading, words) => {
    const set = reading.values.sessions
    const { cores, live } = reading.now
    if (set === undefined)
      return rowOf('sessions', String(defaultSessionLimit(cores)), words.fromCores(cores, CORES_PER_DEFAULT_SESSION), true)
    return rowOf('sessions', String(set), live === null ? MACHINE_LIMIT_FILE : words.live(live), false)
  },
  workers: (reading, words) => {
    const set = reading.values.workers
    const { busy } = reading.now
    if (set === undefined)
      return rowOf('workers', NO_VALUE, words.noCap, true, String(defaultSessionLimit(reading.now.cores)))
    return rowOf('workers', String(set), busy === null ? MACHINE_LIMIT_FILE : words.busy(busy), false)
  },
  loadPerCore: (reading, words) => {
    const set = reading.values.loadPerCore
    const { load, cores } = reading.now
    const why = load === null ? MACHINE_LIMIT_FILE : words.loadNow(load.toFixed(LOAD_DIGITS), cores)
    if (set === undefined)
      return rowOf('loadPerCore', String(DEFAULT_LOAD_PER_CORE), load === null ? words.fromConstant('DEFAULT_LOAD_PER_CORE') : `${words.fromConstant('DEFAULT_LOAD_PER_CORE')} · ${why}`, true)
    return rowOf('loadPerCore', String(set), why, false)
  },
  reviewModel: (reading, words) => {
    const set = reading.values.reviewModel
    const { override } = reading.now
    if (override !== null)
      return rowOf('reviewModel', override.model, words.envOverride(override.variable), false, set === undefined ? override.model : String(set))
    if (set === undefined)
      return rowOf('reviewModel', NO_VALUE, words.clientModel, true, MODEL_PLACEHOLDER)
    return rowOf('reviewModel', String(set), MACHINE_LIMIT_FILE, false)
  },
}

export function configRows(reading: ConfigReading, words: ConfigTreeWords): ConfigRow[] {
  return LIMIT_KEYS.map(key => ROW_OF[key](reading, words))
}

function rowHtml(row: ConfigRow, words: ConfigTreeWords): string {
  const marks = `data-config-key="${row.key}" ${CONFIG_COMMAND}="${escaped(row.command)}"${row.byDefault ? ' data-default' : ''}`
  return `<li class="cfg" ${marks} role="button" tabindex="0" title="${escaped(row.command)}"><span class="cfg-k">${escaped(words.keys[row.key])}</span><b class="cfg-v">${escaped(row.value)}</b><span class="cfg-why">${escaped(row.why)}</span><span class="cfg-edit">${escaped(words.edit)}</span></li>`
}

function shown(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value)
}

function clockOf(at: string): string {
  return CLOCK.exec(at)?.[1] ?? at
}

function changeHtml(change: LimitChangeRow, words: ConfigTreeWords): string {
  const label = (LIMIT_KEYS as readonly string[]).includes(change.key) ? words.keys[change.key as LimitKey] : change.key
  return `<li><span class="mut">${escaped(words.shift(label, shown(change.was), shown(change.became) ?? NO_VALUE))}</span> <span class="cfg-why">${escaped(words.change(change.who, clockOf(change.at)))}</span></li>`
}

function changesHtml(changes: readonly LimitChangeRow[], words: ConfigTreeWords): string {
  const rows = [...changes].reverse().map(change => changeHtml(change, words)).join('')
  return `<li class="cfg-changes"><details><summary><span class="d">${escaped(words.changes(changes.length))}</span></summary><ul class="daemon-mutations">${rows}</ul></details></li>`
}

export function configCell(reading: ConfigReading, words: ConfigTreeWords): string {
  const chip = reading.present ? '' : `<span class="none-chip cfg-nofile">${escaped(words.noFile)}</span>`
  const rows = configRows(reading, words).map(row => rowHtml(row, words)).join('')
  const changes = reading.present ? changesHtml(reading.changes, words) : ''
  return `<div class="miko-config dtree" data-config-tree><details open><summary class="daemons-head"><span class="head-d">${escaped(words.title)}</span>${chip}</summary><ul class="daemon-rows cfg-rows">${rows}${changes}</ul></details></div>`
}
