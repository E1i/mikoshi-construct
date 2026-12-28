import type { DatabaseSync, SQLOutputValue } from 'node:sqlite'
import type { EitherJournal } from '../card/card-reads.js'
import { Buffer } from 'node:buffer'
import { CARD_FOLDED_ON_APPEND } from '../card/card-automaton.js'
import { BUS_PULSE, CHAIN_OBSERVED, REDUCED, REJECTED, TASK_ENQUEUED, TASK_SUPERSEDED } from '../events/events.js'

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

interface ReportEventsQuery {
  types: readonly string[]
  from?: string
  since?: number
  before?: number
  legacy?: EitherJournal
}

type ProjectionKeys = Readonly<Record<string, string>>

export interface ReportBus {
  allTasks: (db: DatabaseSync) => readonly { task_key: string, pr: number | null, head: string | null, state: string }[]
  archivedInState: (db: DatabaseSync) => readonly number[]
  EITHER_JOURNAL: EitherJournal
  eventLog: (db: DatabaseSync) => Record<string, SQLOutputValue>[]
  events: (db: DatabaseSync, query: ReportEventsQuery) => Row[]
  LEASE_FOLDS: object
  openBus: (file: string) => DatabaseSync
  projectionDump: (db: DatabaseSync) => string
  projectionKeys: () => ProjectionKeys
  pullRequests: (db: DatabaseSync) => readonly { pr: number, head: string | null, state: string | null }[]
  reducedThrough: (db: DatabaseSync) => number
  reducePending: (db: DatabaseSync) => void
  TASK_FOLDS: object
  watermarkOf: (db: DatabaseSync, table: string) => number
}

interface Projections {
  incremental: readonly { table: string, folds: object }[]
  report: ReportBus
}

class Period {
  constructor(private readonly bus: ReportBus, private readonly db: DatabaseSync, private readonly since: string) {}

  events(type: string): Row[] {
    return this.bus.events(this.db, { types: [type], from: this.since })
  }

  ticksBetween(fromId: number, toId: number): number {
    return this.bus.events(this.db, { types: [BUS_PULSE], since: fromId, before: toId, legacy: this.bus.EITHER_JOURNAL }).length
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

function prsLine(bus: ReportBus, db: DatabaseSync, period: Period): string {
  const projected = bus.pullRequests(db).map(row => row.state)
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

function supersededLine(bus: ReportBus, db: DatabaseSync, period: Period): string {
  const heads = new Map(bus.pullRequests(db).map(row => [row.pr, row.head]))
  const stale = bus.allTasks(db).filter((task) => {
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

export function foldedOnAppend({ TASK_FOLDS, LEASE_FOLDS }: Pick<ReportBus, 'TASK_FOLDS' | 'LEASE_FOLDS'>): ReadonlySet<string> {
  return new Set([...Object.keys(TASK_FOLDS), ...Object.keys(LEASE_FOLDS), ...CARD_FOLDED_ON_APPEND, CHAIN_OBSERVED])
}

type ProjectionRow = Record<string, unknown>
type Projection = Record<string, ProjectionRow[]>

const NO_REDUCE_MARKER = 0

function replayCutOff(bus: ReportBus, db: DatabaseSync): number {
  const through = bus.reducedThrough(db)
  return through === NO_REDUCE_MARKER ? Number.POSITIVE_INFINITY : through
}

function incrementalCutOffs(db: DatabaseSync, through: number, projections: Projections): Map<string, number> {
  return new Map(projections.incremental.flatMap((projection) => {
    const watermark = Math.max(projections.report.watermarkOf(db, projection.table), through)
    return Object.keys(projection.folds).map(type => [type, watermark] as const)
  }))
}

function keyOf(row: ProjectionRow, key: string | undefined): string {
  return key === undefined ? JSON.stringify(row) : key.split(',').map(column => String(row[column.trim()])).join(', ')
}

function rowsByKey(keys: ProjectionKeys, table: string, rows: ProjectionRow[]): Map<string, ProjectionRow> {
  const key = keys[table]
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

function archivedRowsOf(keys: ProjectionKeys, live: Projection, archived: ReadonlySet<number>): ArchivedRows {
  return new Map(Object.entries(live).map(([table, rows]) => [table, new Set(rows.filter(row => namesAnArchivedCard(row, archived)).map(row => keyOf(row, keys[table])))]))
}

function withoutRenumberedRowid(table: string, row: ProjectionRow): ProjectionRow {
  const rowid = ROWID_THE_ARCHIVE_RENUMBERS[table]
  if (rowid === undefined)
    return row
  const { [rowid]: _renumbered, ...kept } = row
  return kept
}

function openCardsOnly(keys: ProjectionKeys, projection: Projection, archived: ReadonlySet<number>, archivedRows: ArchivedRows): string {
  return JSON.stringify(Object.fromEntries(Object.entries(projection).map(([table, rows]) => {
    const key = keys[table]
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

function replayInputOf(bus: ReportBus, db: DatabaseSync, snapshot: Snapshot): ReplayInput {
  const archived: ReadonlySet<number> = new Set(bus.archivedInState(db))
  if (archived.size === 0)
    return { liveDump: snapshot.liveDump, log: snapshot.events, comparable: dump => dump }
  const keys = bus.projectionKeys()
  const live = JSON.parse(snapshot.liveDump) as Projection
  const archivedRows = archivedRowsOf(keys, live, archived)
  return {
    liveDump: openCardsOnly(keys, live, archived, archivedRows),
    log: openCardEvents(snapshot.events, archived),
    comparable: dump => openCardsOnly(keys, JSON.parse(dump) as Projection, archived, archivedRows),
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

function rowDifferences(keys: ProjectionKeys, live: Projection, replayed: Projection): ReplayDifference[] {
  const differences: ReplayDifference[] = []
  for (const table of [...new Set([...Object.keys(live), ...Object.keys(replayed)])]) {
    const liveRows = rowsByKey(keys, table, live[table] ?? [])
    const replayRows = rowsByKey(keys, table, replayed[table] ?? [])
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
  const bus = projections.report
  db.exec('BEGIN')
  try {
    const liveDump = bus.projectionDump(db)
    const through = replayCutOff(bus, db)
    const incremental = incrementalCutOffs(db, through, projections)
    return { liveDump, through, incremental, events: bus.eventLog(db) }
  }
  finally {
    db.exec('COMMIT')
  }
}

export function replayDifferences(db: DatabaseSync, projections: Projections): { live: number, replayed: number, differences: ReplayDifference[] } {
  const bus = projections.report
  const snapshot = oneSnapshot(db, projections)
  const { through, incremental } = snapshot
  const { liveDump, log, comparable } = replayInputOf(bus, db, snapshot)
  const live = Buffer.from(liveDump)
  const replay = bus.openBus(':memory:')
  try {
    const insert = replay.prepare(`INSERT INTO events (${ALL_EVENT_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    const onAppend = foldedOnAppend(bus)
    const replayed = log.filter(row => Number(row.id) <= (incremental.get(String(row.type)) ?? through) || onAppend.has(String(row.type)))
    for (const row of replayed)
      insert.run(row.id, row.ts, row.type, row.actor, row.card_id, row.pr, row.head, row.dedupe_key, row.payload, row.legacy)
    bus.reducePending(replay)
    const replayDump = comparable(bus.projectionDump(replay))
    const replayBytes = Buffer.from(replayDump)
    const counts = { live: live.length, replayed: replayed.length }
    if (replayBytes.equals(live))
      return { ...counts, differences: [] }
    const differences = rowDifferences(bus.projectionKeys(), JSON.parse(liveDump) as Projection, JSON.parse(replayDump) as Projection)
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
  const period = new Period(projections.report, db, since)
  const ticks = period.events(BUS_PULSE).length
  const skipped = period.events('netwatch.skipped').length
  return [
    `${since === '' ? 'over the whole log' : `since ${since}`}: ${ticks} ticks, ${skipped} skipped polls`,
    prsLine(projections.report, db, period),
    latencyLine(period),
    supersededLine(projections.report, db, period),
    lagLine(period),
    rejectedLine(period),
    replayLine(db, projections),
  ].map(line => `${PREFIX}${line}`)
}
