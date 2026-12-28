import type { ChainRow } from '../../core/session/chain.js'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { excludedCommandsWritten, PROCESS_TABLE_COMMAND } from '../../../src/commands/attach/settings.js'
import { Rejection } from '../../core/events/stored-event.js'
import { LISTING_COMMAND } from '../../core/ports/process-listing.js'
import { MACHINE_DIR_VARIABLE, MACHINE_PROCESSES_FILE, machineProcesses, machineProcessesWriter, PROCESSES_FRESH_MS } from '../../core/quality/machine-sessions.js'
import { realAnswererTools } from '../../nodes/answer/answerer-tools.js'
import { psIdentity, psPgid } from '../../nodes/launch/launch-starter.js'
import { chainProcess, commandLineOf, launchStillRuns, NotListedYet, snapshotProcesses, stopChain } from '../../nodes/restart/chain-process.js'
import { osDescendants } from '../../nodes/review/review-session.js'
import { InMemoryProcessTable, OsProcessTable, parseListing, rowOf, spawnedIdentity, StoredProcessTable, storedRowsOf, userProcessCount } from '../../ports/process-table.js'
import { storedMachineIdentities, tickTables } from '../../supervisor/machine-table.js'
import { outsideOwnGroup } from '../../supervisor/process-groups.js'
import { sampledEveryTick, sampledMachineTable, snapshotIdentities } from '../../supervisor/recorded-worker.js'
import { snapshotSessionPorts } from '../../supervisor/stalled-sessions.js'
import { answererBusOnFakeStore } from '../bus/bus-fake.js'
import { cardTransitionsOnTheFake } from '../bus/merge-bench.js'
import { claudeClient } from '../client/claude-client.js'

const ANSWER_BUS = answererBusOnFakeStore(DatabaseSync, Rejection, cardTransitionsOnTheFake().bus)
const COMPOSITION = path.resolve(import.meta.dirname, '../../supervisor/composition.ts')
const NODE_SUPPLY_SPREADS_THE_SNAPSHOT_IDENTITIES = /export function nodeSupply\(\): ComposedNodeSupply \{\n {2}return \{\n(?: {4}.*\n)* {4}\.\.\.storedMachineIdentities\(\),\n/

afterEach(() => {
  vi.unstubAllEnvs()
})

function deadPid(): number {
  return spawnSync(process.execPath, ['-e', '']).pid!
}

function pathWithFailingListing(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'process-table-failing-'))
  writeFileSync(path.join(dir, 'ps'), '#!/bin/sh\necho "ps: stub failure" >&2\nexit 1\n')
  chmodSync(path.join(dir, 'ps'), 0o755)
  return `${dir}${path.delimiter}${process.env.PATH}`
}

const DEFAULT_MAX_BUFFER = 1024 * 1024
const BUSY_TABLE_ROWS = 40_000
const BUSY_LINE = '  412     1   412 Sat Nov  8 04:21:20 2026 node --import tsx scripts/a.ts --flag x'

function pathWithBusyListing(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'process-table-busy-'))
  writeFileSync(path.join(dir, 'ps'), `#!/bin/sh\nyes '${BUSY_LINE}' | head -n ${BUSY_TABLE_ROWS}\n`)
  chmodSync(path.join(dir, 'ps'), 0o755)
  return `${dir}${path.delimiter}${process.env.PATH}`
}

function pathWhereTheSandboxRefusesAllButTheExcludedLine(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'process-table-sandboxed-'))
  writeFileSync(path.join(dir, 'ps'), `#!/bin/sh\nif [ "ps $*" = "${PROCESS_TABLE_COMMAND}" ]; then echo '${BUSY_LINE}'; exit 0; fi\necho "ps: Operation not permitted" >&2\nexit 1\n`)
  chmodSync(path.join(dir, 'ps'), 0o755)
  return `${dir}${path.delimiter}${process.env.PATH}`
}

function pathListingThreePidsFor(uid: number): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'process-table-user-'))
  writeFileSync(path.join(dir, 'ps'), `#!/bin/sh\nif [ "$*" = "-U ${uid} -o pid=" ]; then printf '  11\\n  12\\n  13\\n'; exit 0; fi\nexit 1\n`)
  chmodSync(path.join(dir, 'ps'), 0o755)
  return `${dir}${path.delimiter}${process.env.PATH}`
}

describe('the process table port', () => {
  it('the process table is read where the sandbox refuses to spawn ps', () => {
    const home = mkdtempSync(path.join(tmpdir(), 'process-table-home-'))
    expect(PROCESS_TABLE_COMMAND).toBe('ps -Ao pid=,ppid=,pgid=,lstart=,args=')
    expect(excludedCommandsWritten(home)).toContain(PROCESS_TABLE_COMMAND)
    vi.stubEnv('PATH', pathWhereTheSandboxRefusesAllButTheExcludedLine())
    const snapshot = new OsProcessTable().snapshot()

    expect(snapshot).toEqual({ readable: true, rows: parseListing(`${BUSY_LINE}\n`) })
  })

  it('the ps listing is read with a buffer larger than the default', () => {
    expect((BUSY_LINE.length + 1) * BUSY_TABLE_ROWS).toBeGreaterThan(DEFAULT_MAX_BUFFER)
    vi.stubEnv('PATH', pathWithBusyListing())
    const snapshot = new OsProcessTable().snapshot()

    expect(snapshot.readable ? snapshot.rows.length : snapshot.reason).toBe(BUSY_TABLE_ROWS)
  })

  it('the in-memory adapter answers as the live one for an alive and a dead pid', () => {
    const gone = deadPid()
    const live = new OsProcessTable().snapshot()
    const own = rowOf(live, process.pid)

    expect(own?.pid).toBe(process.pid)
    expect(rowOf(live, gone)).toBeNull()

    const memory = new InMemoryProcessTable({ rows: [own!] }).snapshot()
    expect(rowOf(memory, process.pid)).toEqual(own)
    expect(rowOf(memory, gone)).toBeNull()
  })

  it('parses pid, parent, group, start and the whole command of a listing line', () => {
    expect(parseListing('  412     1   412 Sat Nov  8 04:21:20 2026 node --import tsx scripts/a.ts --flag x\n')).toEqual([
      { pid: 412, ppid: 1, pgid: 412, started: 'Sat Nov 8 04:21:20 2026', command: 'node --import tsx scripts/a.ts --flag x' },
    ])
  })

  it('an unreadable table answers no row rather than a guess', () => {
    const snapshot = new InMemoryProcessTable({ rows: { unreadable: 'ps: Operation not permitted' } }).snapshot()

    expect(snapshot).toEqual({ readable: false, reason: 'ps: Operation not permitted' })
    expect(rowOf(snapshot, process.pid)).toBeNull()
  })

  it.each([
    { name: 'absent from PATH', searchPath: () => mkdtempSync(path.join(tmpdir(), 'process-table-empty-')), reason: 'ENOENT' },
    { name: 'failing', searchPath: pathWithFailingListing, reason: 'Command failed: ps' },
  ])('the live table is unreadable, with the reason, when its program is $name', ({ searchPath, reason }) => {
    vi.stubEnv('PATH', searchPath())
    const snapshot = new OsProcessTable().snapshot()

    expect(snapshot.readable).toBe(false)
    expect(snapshot.readable ? '' : snapshot.reason).toContain(reason)
  })

  it('the count of a user\'s processes is the lines ps lists for that uid, and is null when ps cannot be run', () => {
    vi.stubEnv('PATH', pathListingThreePidsFor(501))
    expect(userProcessCount(501)).toBe(3)
    expect(userProcessCount(502)).toBeNull()
    vi.stubEnv('PATH', pathWithFailingListing())
    expect(userProcessCount(501)).toBeNull()
  })

  it('the in-memory adapter holds the client cwds and the cpu sample it is given', () => {
    const table = new InMemoryProcessTable({ cwds: { kind: 'listed', cwds: ['/trees/1'] }, cpu: 'COMMAND %CPU' })

    expect(table.clientCwds()).toEqual({ kind: 'listed', cwds: ['/trees/1'] })
    expect(table.cpuSample()).toBe('COMMAND %CPU')
    expect(new InMemoryProcessTable({}).clientCwds()).toEqual({ kind: 'listed', cwds: [] })
  })
})

describe('the callers read facts from the port', () => {
  const row = (pid: number, pgid: number, command: string) => ({ pid, ppid: 1, pgid, started: 'Sat Nov 8 04:21:20 2026', command })

  it('the group of a spawned pid is its row, or the pid itself, as its own group leader, while no snapshot lists it yet', () => {
    expect(psPgid(7, new InMemoryProcessTable({ rows: [row(7, 70, 'node a')] }))).toBe(70)
    expect(psPgid(8, new InMemoryProcessTable({ rows: [row(7, 70, 'node a')] }))).toBe(8)
    expect(psPgid(7, new InMemoryProcessTable({ rows: { unreadable: 'ps refused' } }))).toBe(7)
  })

  it('a child that joins its spawner takes the spawner\'s group and the spawn time until a snapshot lists it', () => {
    const table = new InMemoryProcessTable({ rows: [row(10, 9, 'node worker')] })
    const at = new Date('2026-11-29T10:00:00.000Z')

    expect(spawnedIdentity(table, 'joins-the-spawner', () => at, 10)(11)).toEqual({ pid: 11, pgid: 9, lstart: at.toISOString() })
    expect(spawnedIdentity(table, 'joins-the-spawner', () => at, 12)(11)).toBeNull()
    expect(spawnedIdentity(new InMemoryProcessTable({ rows: [row(10, 9, 'node worker'), row(11, 9, 'agent-session')] }), 'joins-the-spawner', () => at, 10)(11)?.lstart).toBe(new Date('Sat Nov 8 04:21:20 2026').toISOString())
  })

  it('the command line of a pid is its row, and an empty command or no row is null', () => {
    const table = new InMemoryProcessTable({ rows: [row(7, 7, 'node a --flag'), row(8, 8, '')] })
    expect(commandLineOf(7, table)).toBe('node a --flag')
    expect(commandLineOf(8, table)).toBeNull()
    expect(commandLineOf(9, table)).toBeNull()
    expect(commandLineOf(7, new InMemoryProcessTable({ rows: { unreadable: 'ps refused' } }))).toBeNull()
  })

  it('outside its own group leaves out the group of its row, or its own pid as the group when it has no row', () => {
    const rows = [row(10, 10, 'node a'), row(11, 10, 'node b'), row(20, 20, 'node c'), row(30, 30, 'node d')]
    expect(outsideOwnGroup(new InMemoryProcessTable({ rows }), 11)().map(each => each.pid)).toEqual([20, 30])
    expect(outsideOwnGroup(new InMemoryProcessTable({ rows }), 30)().map(each => each.pid)).toEqual([10, 11, 20])
  })

  it('outside its own group with no row of its own takes its pid as the group, and an unreadable table throws when listed', () => {
    expect(outsideOwnGroup(new InMemoryProcessTable({ rows: [row(10, 10, 'node a'), row(41, 40, 'node f')] }), 40)().map(each => each.pid)).toEqual([10])
    expect(() => outsideOwnGroup(new InMemoryProcessTable({ rows: { unreadable: 'ps refused' } }), 40)()).toThrow('ps refused')
  })
})

function countingListing(rows: string): { searchPath: string, calls: (form?: string) => number } {
  const dir = mkdtempSync(path.join(tmpdir(), 'process-table-counted-'))
  const log = path.join(dir, 'calls.log')
  writeFileSync(path.join(dir, 'ps'), `#!/bin/sh\necho "ps $*" >> '${log}'\nprintf '%s\\n' ${rows}\n`)
  chmodSync(path.join(dir, 'ps'), 0o755)
  return { searchPath: `${dir}${path.delimiter}${process.env.PATH}`, calls: (form = 'ps ') => existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(line => line.startsWith(form)).length : 0 }
}

function machineProcessTable(dir?: () => string): StoredProcessTable {
  return new StoredProcessTable(machineProcesses(dir))
}

function listingLine(pid: number, ppid: number, pgid: number, command: string): string {
  return `'${String(pid).padStart(5)} ${String(ppid).padStart(5)} ${String(pgid).padStart(5)} Sat Nov  8 04:21:20 2026 ${command}'`
}

describe('the process table is read once per tick by the supervisor', () => {
  it('with the snapshot present a full node tick spawns no ps', () => {
    const bus = path.join(mkdtempSync(path.join(tmpdir(), 'process-table-bus-')), 'bus.db')
    const machine = mkdtempSync(path.join(tmpdir(), 'process-table-machine-'))
    const spawned = deadPid()
    const listing = countingListing([listingLine(process.pid, 1, 4100, 'node worker --bus x'), listingLine(4200, process.pid, 4200, 'sh card-session s-1')].join(' '))
    vi.stubEnv(MACHINE_DIR_VARIABLE, machine)
    vi.stubEnv('PATH', listing.searchPath)

    const sampled = sampledMachineTable(new OsProcessTable())
    expect(sampled.snapshot().readable).toBe(true)
    expect(sampled.snapshot().readable).toBe(true)
    expect(listing.calls(LISTING_COMMAND)).toBe(1)
    expect(listing.calls('ps -U')).toBe(0)
    expect(existsSync(path.join(machine, MACHINE_PROCESSES_FILE))).toBe(true)
    const sampledBefore = listing.calls()

    expect(readFileSync(COMPOSITION, 'utf8')).toMatch(NODE_SUPPLY_SPREADS_THE_SNAPSHOT_IDENTITIES)
    const supply = storedMachineIdentities()
    expect(supply.ownIdentity!()).toEqual({ pid: process.pid, pgid: 4100, lstart: new Date('Sat Nov 8 04:21:20 2026').toISOString() })
    expect(supply.identityOf!(4200)?.pgid).toBe(4200)
    expect(supply.identityOf!(spawned)).toBeNull()
    expect(snapshotProcesses(machineProcessTable(), Date.now).commandLine(4200)).toBe('sh card-session s-1')
    expect(launchStillRuns({ pgid: spawned, session: 's-2' }, snapshotProcesses(machineProcessTable(), Date.now))).toBe(true)
    expect(chainProcess({ dir: '/shift/lane-1', card_id: 1, parking: 'p', sha: 'a', pid: spawned, leader: spawned, boundary: 0, state: 'running' }, snapshotProcesses(machineProcessTable(), Date.now))).toBe('unknown')
    expect(realAnswererTools(ANSWER_BUS, claudeClient, bus, () => null, process.env, machineProcessTable(), () => new Date()).children!.started({ actor: 'worker:answer:w1', taskKey: 'answer:1:2:abc', kind: 'answer', tree: null }, 4200)).toBe(true)
    expect(snapshotSessionPorts(tickTables(claudeClient).sampledTable).pulseOf('s-1')).toBe('4200')
    expect(psPgid(4200, machineProcessTable())).toBe(4200)
    expect(psIdentity(spawned, machineProcessTable()).pgid).toBe(spawned)
    expect(spawnedIdentity(machineProcessTable(), 'joins-the-spawner')(spawned)?.pgid).toBe(4100)
    expect(osDescendants(machineProcessTable()).table.snapshot().readable).toBe(true)

    expect(listing.calls()).toBe(sampledBefore)
  })

  it('a snapshot older than two ticks reads unknown not dead', () => {
    const machine = mkdtempSync(path.join(tmpdir(), 'process-table-stale-'))
    const rows = storedRowsOf([{ pid: 4200, ppid: 1, pgid: 4200, started: 'Sat Nov 8 04:21:20 2026', command: 'sh card-session s-1' }])
    const takenAt = new Date('2026-01-01T10:00:00.000Z')
    machineProcessesWriter(() => machine)(takenAt, rows)
    const stored = machineProcessTable(() => machine)
    const at = (ms: number): StoredProcessTable => new StoredProcessTable({ read: () => JSON.parse(readFileSync(path.join(machine, MACHINE_PROCESSES_FILE), 'utf8')), freshMs: PROCESSES_FRESH_MS }, undefined, () => takenAt.getTime() + ms)

    expect(at(PROCESSES_FRESH_MS).snapshot().readable).toBe(true)
    const stale = at(PROCESSES_FRESH_MS + 1).snapshot()
    expect(stale.readable).toBe(false)
    expect(stale.readable ? '' : stale.reason).toContain('past the 120s of two ticks')
    expect(stored.snapshot().readable).toBe(false)

    vi.stubEnv(MACHINE_DIR_VARIABLE, machine)
    expect(() => snapshotProcesses(machineProcessTable(), Date.now).commandLine(4200)).toThrow(NotListedYet)
    expect(launchStillRuns({ pgid: 4200, session: 'another-session' }, snapshotProcesses(machineProcessTable(), Date.now))).toBe(true)
    expect(chainProcess({ dir: '/shift/lane-1', card_id: 1, parking: 'p', sha: 'a', pid: 4200, leader: 4200, boundary: 0, state: 'running' }, snapshotProcesses(machineProcessTable(), Date.now))).toBe('unknown')
    expect(snapshotIdentities(machineProcessTable()).identityOf!(4200)).toBeNull()
  })

  it('no snapshot and a malformed snapshot are unreadable, never an empty table', () => {
    const machine = mkdtempSync(path.join(tmpdir(), 'process-table-absent-'))
    expect(machineProcessTable(() => machine).snapshot()).toEqual({ readable: false, reason: 'no process snapshot: the supervisor has not written one' })
    writeFileSync(path.join(machine, MACHINE_PROCESSES_FILE), JSON.stringify({ at: new Date().toISOString(), rows: [{ pid: 'x' }] }))
    expect(machineProcessTable(() => machine).snapshot()).toEqual({ readable: false, reason: 'the stored process snapshot is malformed' })
    expect(commandLineOf(4200, machineProcessTable(() => machine))).toBeNull()
  })
})

describe('a pid no snapshot lists is unknown until a later snapshot still lacks it', () => {
  const chain = (pid: number): ChainRow => ({ dir: '/shift/lane-1', card_id: 1, parking: 'p', sha: 'a', pid, leader: pid, boundary: 0, state: 'running' })

  it('a chain leader started after the snapshot is unknown, not gone, and gone once a later snapshot lacks it', () => {
    const machine = mkdtempSync(path.join(tmpdir(), 'process-table-later-'))
    const write = machineProcessesWriter(() => machine)
    const rows = storedRowsOf([{ pid: 4200, ppid: 1, pgid: 4200, started: 'Sat Nov 8 04:21:20 2026', command: 'sh /shift/lane-1' }])
    let now = Date.parse('2026-11-29T10:00:00.000Z')
    write(new Date(now), rows)
    const table = snapshotProcesses(new StoredProcessTable(machineProcesses(() => machine), undefined, () => now), () => now)

    expect(chainProcess(chain(4300), table)).toBe('unknown')
    expect(launchStillRuns({ pgid: 4300, session: '/shift/lane-1' }, table)).toBe(true)
    expect(() => stopChain(chain(4300), table)).toThrow('not in the process snapshot yet')
    now += 1_000
    expect(chainProcess(chain(4300), table)).toBe('unknown')
    write(new Date(now + 1_000), rows)
    now += 2_000
    expect(chainProcess(chain(4300), table)).toBe('gone')
    expect(launchStillRuns({ pgid: 4300, session: '/shift/lane-1' }, table)).toBe(false)
    expect(chainProcess(chain(4200), table)).toBe('live')
  })

  it('the supervisor samples the table on every tick before it pauses', async () => {
    let sampled = 0
    let paused = 0
    const table = { snapshot: () => {
      sampled += 1
      return { readable: true as const, rows: [] }
    }, clientCwds: () => ({ kind: 'listed' as const, cwds: [] }), cpuSample: () => '' }
    const pause = sampledEveryTick(table, async () => {
      paused += 1
    })

    await pause()
    await pause()
    expect({ sampled, paused }).toEqual({ sampled: 2, paused: 2 })
  })
})
