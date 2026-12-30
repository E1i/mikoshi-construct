import type { ClientProcesses, ProcessCwds } from './client/contract.js'
import type { ProcessMark } from './process/contract.js'
import { execFileSync } from 'node:child_process'
import process from 'node:process'
import { LISTING_COLUMNS, LISTING_PROGRAM, sameStart } from '../core/ports/process-listing.js'

export const TECHNOLOGY_WORDS = ['lsof', 'ps', 'top'] as const

export interface ProcessRow {
  pid: number
  ppid: number
  pgid: number
  started: string
  command: string
}

export type ProcessSnapshot
  = | { readable: true, rows: readonly ProcessRow[] }
    | { readable: false, reason: string }

export interface ProcessTable {
  snapshot: () => ProcessSnapshot
  clientCwds: () => ProcessCwds
  cpuSample: () => string
}

const LISTING_LINE = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]+\s+\d{4})\s?(.*)$/
const CWD_FIELD = 'n'
const NO_CLIENT_FOUND = 1
const SAMPLE_ARGS = ['-l', '2', '-s', '1', '-n', '1000', '-stats', 'command,cpu']
const SAMPLE_BUFFER = 1 << 26
const LISTING_BUFFER = 1 << 26

function firstLine(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).split('\n')[0]!.trim()
}

export function parseListing(output: string): ProcessRow[] {
  return output.split('\n').flatMap((line) => {
    const found = LISTING_LINE.exec(line)
    return found === null
      ? []
      : [{ pid: Number(found[1]), ppid: Number(found[2]), pgid: Number(found[3]), started: found[4]!.replace(/\s+/g, ' '), command: found[5]!.trim() }]
  })
}

export function rowOf(snapshot: ProcessSnapshot, pid: number): ProcessRow | null {
  return snapshot.readable ? snapshot.rows.find(row => row.pid === pid) ?? null : null
}

export interface RowIdentity {
  pid: number
  pgid: number
  lstart: string
}

export function lstartOf(row: ProcessRow): string | null {
  const ms = Date.parse(row.started)
  return Number.isNaN(ms) ? null : new Date(ms).toISOString()
}

export function identityOf(snapshot: ProcessSnapshot, pid: number): RowIdentity | null {
  const row = rowOf(snapshot, pid)
  const lstart = row === null ? null : lstartOf(row)
  return row === null || lstart === null ? null : { pid, pgid: row.pgid, lstart }
}

export function rowsOf(snapshot: ProcessSnapshot): readonly ProcessRow[] {
  if (!snapshot.readable)
    throw new Error(`the process table could not be read: ${snapshot.reason}`)
  return snapshot.rows
}

export function markOf({ pid, started }: ProcessMark): ProcessMark {
  return { pid, started }
}

export function sameProcess(recorded: ProcessMark, running: ProcessMark): boolean {
  return recorded.pid === running.pid && sameStart(recorded.started, running.started)
}

export function leaderIsReused(rows: readonly ProcessRow[], leader: number, known: readonly ProcessMark[]): boolean {
  const row = rows.find(each => each.pid === leader)
  const marks = known.filter(mark => mark.pid === leader)
  return row !== undefined && marks.length > 0 && !marks.some(mark => sameProcess(mark, row))
}

export function treeRows(rows: readonly ProcessRow[], leader: number, known: readonly ProcessMark[] = []): ProcessRow[] {
  const reused = leaderIsReused(rows, leader, known)
  const tree = new Map<number, ProcessRow>()
  let fresh = rows.filter(row => (!reused && (row.pid === leader || row.pgid === leader)) || known.some(mark => sameProcess(mark, row)))
  while (fresh.length > 0) {
    fresh.forEach(row => tree.set(row.pid, row))
    fresh = rows.filter(row => !tree.has(row.pid) && (tree.has(row.ppid) || tree.has(row.pgid)))
  }
  return [...tree.values()]
}

export type ClientProcessNames = Pick<ClientProcesses, 'processNames'>

const NO_CLIENT_NAMED: ClientProcessNames = { processNames: [] }

function clientNameArgs(client: ClientProcessNames): string[] {
  return client.processNames.flatMap(name => ['-c', name])
}

export function clientCwdsCommand(client: ClientProcessNames): string {
  return `lsof ${clientNameArgs(client).join(' ')}`
}

function cwdsIn(output: string): string[] {
  return output.split('\n').filter(line => line.startsWith(CWD_FIELD)).map(line => line.slice(CWD_FIELD.length))
}

export type ListedFolder = { kind: 'folder', folder: string } | { kind: 'unread', reason: string }

export function listedWorkingFolder(pid: number): ListedFolder {
  try {
    const [folder] = cwdsIn(execFileSync('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-F', CWD_FIELD], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }))
    return folder === undefined ? { kind: 'unread', reason: `lsof named no working folder of ${pid}` } : { kind: 'folder', folder }
  }
  catch (error) {
    return { kind: 'unread', reason: firstLine(error) }
  }
}

const USER_COUNT_TIMEOUT_MS = 2_000

export function userProcessCount(uid: number): number | null {
  try {
    const listed = execFileSync('ps', ['-U', String(uid), '-o', 'pid='], { encoding: 'utf8', timeout: USER_COUNT_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'ignore'] })
    return listed.split('\n').filter(line => line.trim() !== '').length
  }
  catch {
    return null
  }
}

export class OsProcessTable implements ProcessTable {
  constructor(private readonly client: ClientProcessNames = NO_CLIENT_NAMED) {}

  snapshot(): ProcessSnapshot {
    try {
      return { readable: true, rows: parseListing(execFileSync(LISTING_PROGRAM, [...LISTING_COLUMNS], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' }, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: LISTING_BUFFER })) }
    }
    catch (error) {
      return { readable: false, reason: firstLine(error) }
    }
  }

  clientCwds(): ProcessCwds {
    if (this.client.processNames.length === 0)
      return { kind: 'unreadable', why: 'no client adapter named its processes to this process table' }
    try {
      return { kind: 'listed', cwds: cwdsIn(execFileSync('lsof', ['-a', ...clientNameArgs(this.client), '-d', 'cwd', '-F', CWD_FIELD], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })) }
    }
    catch (error) {
      const failed = error as { status?: unknown, stdout?: unknown }
      if (failed.status === NO_CLIENT_FOUND)
        return { kind: 'listed', cwds: cwdsIn(typeof failed.stdout === 'string' ? failed.stdout : '') }
      return { kind: 'unreadable', why: error instanceof Error ? error.message.trim() : String(error) }
    }
  }

  cpuSample(): string {
    return execFileSync('top', SAMPLE_ARGS, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: SAMPLE_BUFFER })
  }
}

export interface StoredProcessRow {
  pid: number
  ppid: number
  pgid: number
  lstart: string
  args: string
}

export function storedRowsOf(rows: readonly ProcessRow[]): StoredProcessRow[] {
  return rows.map(row => ({ pid: row.pid, ppid: row.ppid, pgid: row.pgid, lstart: row.started, args: row.command }))
}

function wholeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function rowStored(value: unknown): ProcessRow | null {
  const row = value as Partial<StoredProcessRow> | null
  if (typeof row !== 'object' || row === null || !wholeNumber(row.pid) || !wholeNumber(row.ppid) || !wholeNumber(row.pgid) || typeof row.lstart !== 'string' || typeof row.args !== 'string')
    return null
  return { pid: row.pid, ppid: row.ppid, pgid: row.pgid, started: row.lstart, command: row.args }
}

export interface TakenSnapshot {
  snapshot: ProcessSnapshot
  atMs: number | null
}

function unreadable(reason: string): TakenSnapshot {
  return { snapshot: { readable: false, reason }, atMs: null }
}

function snapshotStored(stored: unknown, nowMs: number, freshMs: number): TakenSnapshot {
  if (stored === null || stored === undefined)
    return unreadable('no process snapshot: the supervisor has not written one')
  const { at, rows } = stored as { at?: unknown, rows?: unknown }
  const atMs = typeof at === 'string' ? Date.parse(at) : Number.NaN
  const read = Array.isArray(rows) ? rows.map(rowStored) : null
  if (Number.isNaN(atMs) || read === null || read.includes(null))
    return unreadable('the stored process snapshot is malformed')
  const ageMs = nowMs - atMs
  if (ageMs > freshMs)
    return unreadable(`the process snapshot taken at ${at as string} is ${Math.round(ageMs / 1000)}s old, past the ${freshMs / 1000}s of two ticks, so no row of it is current`)
  return { snapshot: { readable: true, rows: read as ProcessRow[] }, atMs }
}

export interface StoredProcesses {
  read: () => unknown
  freshMs: number
}

export class StoredProcessTable implements ProcessTable {
  private readonly live: OsProcessTable

  constructor(private readonly stored: StoredProcesses, client: ClientProcessNames = NO_CLIENT_NAMED, private readonly now: () => number = Date.now) {
    this.live = new OsProcessTable(client)
  }

  snapshot(): ProcessSnapshot {
    return this.taken().snapshot
  }

  taken(): TakenSnapshot {
    return snapshotStored(this.stored.read(), this.now(), this.stored.freshMs)
  }

  clientCwds(): ProcessCwds {
    return this.live.clientCwds()
  }

  cpuSample(): string {
    return this.live.cpuSample()
  }
}

export const REUSED_SAMPLE_MS = 1_000

export class SampledProcessTable implements ProcessTable {
  private last: { at: number, snapshot: ProcessSnapshot } | null = null

  constructor(private readonly source: ProcessTable, private readonly store: (at: Date, rows: readonly StoredProcessRow[]) => void, private readonly now: () => number = Date.now, private readonly reuseMs: number = REUSED_SAMPLE_MS) {}

  snapshot(): ProcessSnapshot {
    const at = this.now()
    if (this.last !== null && at - this.last.at < this.reuseMs)
      return this.last.snapshot
    const snapshot = this.source.snapshot()
    this.last = { at, snapshot }
    if (snapshot.readable)
      this.store(new Date(at), storedRowsOf(snapshot.rows))
    return snapshot
  }

  clientCwds(): ProcessCwds {
    return this.source.clientCwds()
  }

  cpuSample(): string {
    return this.source.cpuSample()
  }
}

export type SpawnedGroup = 'leads-its-group' | 'joins-the-spawner'

export function spawnedIdentity(table: ProcessTable, group: SpawnedGroup, clock: () => Date = () => new Date(), spawner: number = process.pid): (pid: number) => RowIdentity | null {
  return (pid) => {
    const snapshot = table.snapshot()
    const listed = identityOf(snapshot, pid)
    if (listed !== null)
      return listed
    const pgid = group === 'leads-its-group' ? pid : rowOf(snapshot, spawner)?.pgid
    return pgid === undefined ? null : { pid, pgid, lstart: clock().toISOString() }
  }
}

export function clientCwdsOf(client: ClientProcessNames): () => ProcessCwds {
  const table = new OsProcessTable(client)
  return () => table.clientCwds()
}

export interface InMemoryProcesses {
  rows?: readonly ProcessRow[] | { unreadable: string }
  cwds?: ProcessCwds
  cpu?: string
}

export class InMemoryProcessTable implements ProcessTable {
  constructor(private readonly held: InMemoryProcesses) {}

  snapshot(): ProcessSnapshot {
    const rows = this.held.rows ?? []
    return 'unreadable' in rows ? { readable: false, reason: rows.unreadable } : { readable: true, rows }
  }

  clientCwds(): ProcessCwds {
    return this.held.cwds ?? { kind: 'listed', cwds: [] }
  }

  cpuSample(): string {
    return this.held.cpu ?? ''
  }
}
