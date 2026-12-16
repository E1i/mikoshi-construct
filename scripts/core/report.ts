import type { DatabaseSync, SQLOutputValue } from 'node:sqlite'
import type { BusEventRow } from './bus-contract.js'
import { Buffer } from 'node:buffer'
import { realpathSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { busProjections, pullRequests, SESSION_BUS } from '../supervisor/composition.js'
import { defaultBusPath } from './bus-path.js'
import { CARD_FOLDED_ON_APPEND } from './card-automaton.js'
import { BUS_PULSE, CHAIN_OBSERVED, REDUCED, REJECTED, REVIEW_RECORDED, TASK_ENQUEUED, TASK_SUPERSEDED, UPDATE_DONE } from './events.js'

const { allTasks, archivedInState, EITHER_JOURNAL, eventLog, events, LEASE_FOLDS, openBus, projectionDump, projectionKeys, reduce, reducedThrough, TASK_FOLDS, watermarkOf } = SESSION_BUS
const PROJECTION_KEYS = projectionKeys()

type Projections = ReturnType<typeof busProjections>

export interface RecordedVerdict {
  verdict: string
  rulesVersion: number | null
}

type VerdictRow = Pick<BusEventRow, 'type' | 'head' | 'payload' | 'data'>

function recordsAVerdictOn(head: string): (row: VerdictRow) => boolean {
  return row => row.type === REVIEW_RECORDED ? row.head === head : row.data?.to === head && row.data.carried !== undefined && row.data.carried !== null
}

export function recordedVerdictIn(newestFirst: readonly VerdictRow[], head: string): RecordedVerdict | null {
  const row = newestFirst.find(recordsAVerdictOn(head))
  if (row === undefined)
    return null
  const payload = JSON.parse(row.payload) as { verdict?: unknown, carried?: unknown, rules_version?: unknown }
  const verdict = row.type === REVIEW_RECORDED ? payload.verdict : payload.carried
  return typeof verdict === 'string' ? { verdict, rulesVersion: typeof payload.rules_version === 'number' ? payload.rules_version : null } : null
}

export function recordedVerdictOn(db: DatabaseSync, pr: number, head: string): RecordedVerdict | null {
  return recordedVerdictIn(events(db, { types: [REVIEW_RECORDED, UPDATE_DONE], pr, newestFirst: true }), head)
}

export const PREFIX = '[bus:report] '

export const EXIT_CRITERIA = {
  prs: 'prs projection',
  latency: 'review latency',
  superseded: 'superseded old-head tasks',
  lag: 'projection lag',
  rejected: 'reducer.rejected',
  replay: 'replay byte-diff',
} as const

const ALL_EVENT_COLUMNS = 'id, ts, type, actor, card_id, pr, head, dedupe_key, payload, legacy'

interface Row {
  id: number
  card_id: number | null
  pr: number | null
  head: string | null
  payload: string
}

class Period {
  constructor(private readonly db: DatabaseSync, private readonly since: string) {}

  events(type: string): Row[] {
    return events(this.db, { types: [type], from: this.since })
  }

  ticksBetween(fromId: number, toId: number): number {
    return events(this.db, { types: [BUS_PULSE], since: fromId, before: toId, legacy: EITHER_JOURNAL }).length
  }
}

function payload(row: Row): Record<string, unknown> {
  return JSON.parse(row.payload) as Record<string, unknown>
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2
}

const PR_STATES = ['open', 'merged', 'closed'] as const

function prsLine(db: DatabaseSync, period: Period): string {
  const projected = pullRequests(db).map(row => row.state)
  const counts = PR_STATES.map(state => `${state} ${projected.filter(each => each === state).length}`).join(', ')
  const closings = period.events('pr.closed').map(row => payload(row).merged === true)
  return `${EXIT_CRITERIA.prs}: ${projected.length} in the projection (${counts}); `
    + `transitions seen: merged ${closings.filter(Boolean).length}, closed ${closings.filter(merged => !merged).length}`
}

function eligible(row: Row): boolean {
  const observed = payload(row)
  return row.card_id !== null && observed.ci === 'green' && observed.verdict_on_head === undefined
}

function latencyLine(period: Period): string {
  const queued = new Map(period.events(TASK_ENQUEUED).filter(row => payload(row).queue === 'review').map(row => [`${row.pr}:${row.head}`, row.id]))
  const firstEligible = new Map<string, Row>()
  for (const row of period.events('pr.observed')) {
    const head = `${row.pr}:${row.head}`
    if (!firstEligible.has(head) && eligible(row))
      firstEligible.set(head, row)
  }
  const latencies: number[] = []
  const waiting: string[] = []
  for (const [head, row] of firstEligible) {
    const queuedId = queued.get(head)
    if (queuedId === undefined)
      waiting.push(`#${row.pr}@${row.head!.slice(0, 7)}`)
    else
      latencies.push(period.ticksBetween(row.id, queuedId))
  }
  const summary = latencies.length === 0 ? 'no head queued' : `${latencies.length} heads queued, median ${median(latencies)} ticks, max ${Math.max(...latencies)} ticks`
  return `${EXIT_CRITERIA.latency}: ${summary}; green with no verdict and not queued: ${waiting.join(', ') || 'none'}`
}

function supersededLine(db: DatabaseSync, period: Period): string {
  const heads = new Map(pullRequests(db).map(row => [row.pr, row.head]))
  const stale = allTasks(db).filter((task) => {
    const head = task.pr === null ? undefined : heads.get(task.pr)
    return task.state === 'queued' && typeof head === 'string' && task.head !== null && task.head !== head
  }).map(task => task.task_key).sort()
  return `${EXIT_CRITERIA.superseded}: ${period.events(TASK_SUPERSEDED).length} superseded; still queued on an old head: ${stale.join(', ') || 'none'}`
}

function lagLine(period: Period): string {
  const reductions = period.events(REDUCED).map(row => ({ id: row.id, through: Number(payload(row).through_event_id) }))
  const ticks = period.events(BUS_PULSE).filter(row => Number(payload(row).written) > 0)
  const lags: number[] = []
  let unreduced = 0
  for (const tick of ticks) {
    const covering = reductions.find(reduction => reduction.through >= tick.id)
    if (covering === undefined)
      unreduced += 1
    else
      lags.push(period.ticksBetween(tick.id, covering.id))
  }
  const summary = lags.length === 0 ? 'no tick reduced' : `max ${Math.max(...lags)} ticks over ${lags.length} ticks that wrote events`
  return `${EXIT_CRITERIA.lag}: ${summary}; not reduced yet: ${unreduced}`
}

function rejectedLine(period: Period): string {
  const byType = new Map<string, number>()
  const rejections = period.events(REJECTED)
  for (const row of rejections) {
    const type = String(payload(row).type)
    byType.set(type, (byType.get(type) ?? 0) + 1)
  }
  const detail = [...byType].map(([type, count]) => `${type} ${count}`).join(', ')
  return `${EXIT_CRITERIA.rejected}: ${rejections.length}${detail === '' ? '' : ` (${detail})`}`
}

export const FOLDED_ON_APPEND: ReadonlySet<string> = new Set([...Object.keys(TASK_FOLDS), ...Object.keys(LEASE_FOLDS), ...CARD_FOLDED_ON_APPEND, CHAIN_OBSERVED])

type ProjectionRow = Record<string, unknown>
type Projection = Record<string, ProjectionRow[]>

const NO_REDUCE_MARKER = 0

function replayCutOff(db: DatabaseSync): number {
  const through = reducedThrough(db)
  return through === NO_REDUCE_MARKER ? Number.POSITIVE_INFINITY : through
}

function incrementalCutOffs(db: DatabaseSync, through: number, projections: Projections): Map<string, number> {
  return new Map(projections.incremental.flatMap((projection) => {
    const watermark = Math.max(watermarkOf(db, projection.table), through)
    return Object.keys(projection.folds).map(type => [type, watermark] as const)
  }))
}

function keyOf(row: ProjectionRow, key: string | undefined): string {
  return key === undefined ? JSON.stringify(row) : key.split(',').map(column => String(row[column.trim()])).join(', ')
}

function rowsByKey(table: string, rows: ProjectionRow[]): Map<string, ProjectionRow> {
  const key = PROJECTION_KEYS[table]
  return new Map(rows.map(row => [keyOf(row, key), row]))
}

type EventLog = Record<string, SQLOutputValue>[]

const CARD_LIST_COLUMNS = ['cards', 'scope'] as const
const ROWID_THE_ARCHIVE_RENUMBERS: Readonly<Record<string, string>> = { tasks: 'id' }

function cardListOf(value: unknown): number[] {
  if (typeof value !== 'string')
    return []
  try {
    const parsed: unknown = JSON.parse(value)
    return Array.isArray(parsed) ? parsed.map(Number) : []
  }
  catch {
    return []
  }
}

function cardsNamedBy(row: ProjectionRow): number[] {
  const own = row.card_id === null || row.card_id === undefined ? [] : [Number(row.card_id)]
  return [...own, ...CARD_LIST_COLUMNS.flatMap(column => cardListOf(row[column]))]
}

function namesAnArchivedCard(row: ProjectionRow, archived: ReadonlySet<number>): boolean {
  return cardsNamedBy(row).some(card => archived.has(card))
}

type ArchivedRows = ReadonlyMap<string, ReadonlySet<string>>

function archivedRowsOf(live: Projection, archived: ReadonlySet<number>): ArchivedRows {
  return new Map(Object.entries(live).map(([table, rows]) => [table, new Set(rows.filter(row => namesAnArchivedCard(row, archived)).map(row => keyOf(row, PROJECTION_KEYS[table])))]))
}

function withoutRenumberedRowid(table: string, row: ProjectionRow): ProjectionRow {
  const rowid = ROWID_THE_ARCHIVE_RENUMBERS[table]
  if (rowid === undefined)
    return row
  const { [rowid]: _renumbered, ...kept } = row
  return kept
}

function openCardsOnly(projection: Projection, archived: ReadonlySet<number>, archivedRows: ArchivedRows): string {
  return JSON.stringify(Object.fromEntries(Object.entries(projection).map(([table, rows]) => {
    const key = PROJECTION_KEYS[table]
    const open = rows.filter(row => !namesAnArchivedCard(row, archived) && archivedRows.get(table)?.has(keyOf(row, key)) !== true)
    return [table, open.map(row => withoutRenumberedRowid(table, row))]
  })))
}

function ofAnOpenCard(row: EventLog[number], archived: ReadonlySet<number>): boolean {
  return row.card_id === null || !archived.has(Number(row.card_id))
}

function pullRequestsOpenCardsName(log: EventLog, archived: ReadonlySet<number>): ReadonlySet<number> {
  return new Set(log.filter(row => row.card_id !== null && row.pr !== null && ofAnOpenCard(row, archived)).map(row => Number(row.pr)))
}

function openCardEvents(log: EventLog, archived: ReadonlySet<number>): EventLog {
  const read = pullRequestsOpenCardsName(log, archived)
  return log.filter(row => ofAnOpenCard(row, archived) || (row.pr !== null && read.has(Number(row.pr))))
}

interface ReplayInput {
  liveDump: string
  log: EventLog
  comparable: (replayDump: string) => string
}

function replayInputOf(db: DatabaseSync, snapshot: Snapshot): ReplayInput {
  const archived: ReadonlySet<number> = new Set(archivedInState(db))
  if (archived.size === 0)
    return { liveDump: snapshot.liveDump, log: snapshot.events, comparable: dump => dump }
  const live = JSON.parse(snapshot.liveDump) as Projection
  const archivedRows = archivedRowsOf(live, archived)
  return {
    liveDump: openCardsOnly(live, archived, archivedRows),
    log: openCardEvents(snapshot.events, archived),
    comparable: dump => openCardsOnly(JSON.parse(dump) as Projection, archived, archivedRows),
  }
}

function shown(value: unknown): string {
  return JSON.stringify(value) ?? 'absent'
}

function fieldDifferences(live: ProjectionRow, replayed: ProjectionRow): string[] {
  const fields = [...new Set([...Object.keys(live), ...Object.keys(replayed)])]
  return fields.filter(field => shown(live[field]) !== shown(replayed[field])).map(field => `${field} live ${shown(live[field])}, replay ${shown(replayed[field])}`)
}

export interface ReplayDifference {
  table: string | null
  line: string
}

function rowDifferences(live: Projection, replayed: Projection): ReplayDifference[] {
  const differences: ReplayDifference[] = []
  for (const table of [...new Set([...Object.keys(live), ...Object.keys(replayed)])]) {
    const liveRows = rowsByKey(table, live[table] ?? [])
    const replayRows = rowsByKey(table, replayed[table] ?? [])
    for (const [key, row] of liveRows) {
      const other = replayRows.get(key)
      if (other === undefined)
        differences.push({ table, line: `${table} ${key}: live only` })
      else if (fieldDifferences(row, other).length > 0)
        differences.push({ table, line: `${table} ${key}: ${fieldDifferences(row, other).join('; ')}` })
    }
    for (const key of replayRows.keys()) {
      if (!liveRows.has(key))
        differences.push({ table, line: `${table} ${key}: replay only` })
    }
  }
  return differences
}

interface Snapshot {
  liveDump: string
  through: number
  incremental: Map<string, number>
  events: EventLog
}

function oneSnapshot(db: DatabaseSync, projections: Projections): Snapshot {
  db.exec('BEGIN')
  try {
    const liveDump = projectionDump(db)
    const through = replayCutOff(db)
    const incremental = incrementalCutOffs(db, through, projections)
    return { liveDump, through, incremental, events: eventLog(db) }
  }
  finally {
    db.exec('COMMIT')
  }
}

export function replayDifferences(db: DatabaseSync, projections: Projections): { live: number, replayed: number, differences: ReplayDifference[] } {
  const snapshot = oneSnapshot(db, projections)
  const { through, incremental } = snapshot
  const { liveDump, log, comparable } = replayInputOf(db, snapshot)
  const live = Buffer.from(liveDump)
  const replay = openBus(':memory:')
  try {
    const insert = replay.prepare(`INSERT INTO events (${ALL_EVENT_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    const replayed = log.filter(row => Number(row.id) <= (incremental.get(String(row.type)) ?? through) || FOLDED_ON_APPEND.has(String(row.type)))
    for (const row of replayed)
      insert.run(row.id, row.ts, row.type, row.actor, row.card_id, row.pr, row.head, row.dedupe_key, row.payload, row.legacy)
    reduce(replay, 'pending', projections)
    const replayDump = comparable(projectionDump(replay))
    const replayBytes = Buffer.from(replayDump)
    const counts = { live: live.length, replayed: replayed.length }
    if (replayBytes.equals(live))
      return { ...counts, differences: [] }
    const differences = rowDifferences(JSON.parse(liveDump) as Projection, JSON.parse(replayDump) as Projection)
    if (differences.length > 0)
      return { ...counts, differences }
    const at = [...live].findIndex((byte, index) => byte !== replayBytes[index])
    return { ...counts, differences: [{ table: null, line: `differs from byte ${at === -1 ? Math.min(live.length, replayBytes.length) : at} (live ${live.length} bytes, replay ${replayBytes.length})` }] }
  }
  finally {
    replay.close()
  }
}

function replayLine(db: DatabaseSync, projections: Projections): string {
  const { live, differences } = replayDifferences(db, projections)
  return `${EXIT_CRITERIA.replay}: ${differences.length === 0 ? `none, ${live} bytes identical` : differences.map(difference => difference.line).join(' | ')}`
}

export interface ShadowReading {
  problems: string[]
  foreign: string[]
}

export type ReadSet = ReadonlySet<string>

function readBy(readSet: ReadSet | undefined, difference: ReplayDifference): boolean {
  return readSet === undefined || difference.table === null || readSet.has(difference.table)
}

export function shadowReading(db: DatabaseSync, projections: Projections, readSet?: ReadSet): ShadowReading {
  const { differences } = replayDifferences(db, projections)
  const replayLines = (read: boolean): string[] => differences.filter(difference => readBy(readSet, difference) === read).map(difference => `${EXIT_CRITERIA.replay}: ${difference.line}`)
  return { problems: replayLines(true), foreign: replayLines(false) }
}

export function shadowReport(db: DatabaseSync, since: string, projections: Projections): string[] {
  const period = new Period(db, since)
  const ticks = period.events(BUS_PULSE).length
  const skipped = period.events('netwatch.skipped').length
  return [
    `${since === '' ? 'over the whole log' : `since ${since}`}: ${ticks} ticks, ${skipped} skipped polls`,
    prsLine(db, period),
    latencyLine(period),
    supersededLine(db, period),
    lagLine(period),
    rejectedLine(period),
    replayLine(db, projections),
  ].map(line => `${PREFIX}${line}`)
}

function sinceOf(argv: string[]): string {
  const index = argv.indexOf('--since')
  return index === -1 ? '' : argv[index + 1] ?? ''
}

function main(): number {
  const db = openBus(defaultBusPath())
  try {
    console.log(shadowReport(db, sinceOf(process.argv), busProjections()).join('\n'))
    return 0
  }
  finally {
    db.close()
  }
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = main()
