import type { DatabaseSync, StatementSync } from 'node:sqlite'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { ATTACH_RECORD_FILE, MANIFEST_FILE } from '../../../src/manifest.js'
import { BuildCursor } from '../../cli/board-page/sections.js'
import { busJson, cursorReadsOf, printBoard } from '../../cli/board-root.js'
import { ARCHIVE_EVERY_MS, archiveClosedCards, archivedCardOf, archivedCards, archivedEventsOf, archivedInState, autoVacuumOf, BusArchive, CARD_TABLES, closedCardsToArchive, convertBusAtStart, reclaimSpace } from '../../core/archive.js'
import { BUS_CONTRACT } from '../../core/bus-adapter.js'
import { REBUILD_RULES } from '../../core/bus-readings.js'
import { BUS_VERSION_RECORD } from '../../core/bus-version.js'
import { AMEND_SOURCE, unsatisfiedDependencies } from '../../core/card/card-automaton.js'
import { ADMIT_COMMAND } from '../../core/command-registry/owner-commands.js'
import { appendEvent, openBus, openWordedWait as openBusWait } from '../../core/db.js'
import { events, lastEventId, watermarkRows } from '../../core/events-query.js'
import { CARD_ADMITTED, CARD_CLOSED, CARD_DROPPED, CARD_PLANNED, CARD_STARTED, DECISION_EXPIRED, OWNER_WAIT_CLOSED, OWNER_WAIT_OPENED, PLAN_OPENED, PR_CLOSED, PR_OBSERVED, REJECTED, REVIVE_SOURCE, ROLE_STOPPED, TASK_ENQUEUED } from '../../core/events/events.js'
import { archivePathOf, machineBusPath } from '../../core/layout/bus-path.js'
import { prClosed } from '../../core/observations.js'
import { mutationIdOf } from '../../core/quality/mutation-record.js'
import { mutationRowsOf } from '../../core/quality/mutation-rows.js'
import { projectionDump, reduce } from '../../core/reducer.js'
import { mutationRepositoryOf } from '../../core/repositories/mutation-repository.js'
import { replayDifferences } from '../../core/session/report.js'
import { openDatabase } from '../../core/sqlite.js'
import { cardLives, cardLivesFold, droppedCards, launchableCard } from '../../nodes/launch/card-lives.js'
import { expireDecisions } from '../../policy/decisions/index.js'
import { GhCiRuns } from '../../ports/ci-reading.js'
import { prObserved } from '../../ports/netwatch.js'
import { mutationSurvivorsWatch, ownerOfPull } from '../../supervisor/composition-merge.js'
import { busProjections, DECISION_EVENT_READS, decisionsOfTheBus, LAUNCH_BUS, SUPERVISOR_BUS } from '../../supervisor/composition.js'
import { cardStandings } from '../../supervisor/run.js'
import { recordDecision } from '../bus/decisions-on.js'
import { sha } from '../bus/github-fake.js'

const ENDED_AT = '2026-11-04T10:00:00.000Z'
const NOW_MS = Date.parse('2026-11-30T10:00:00.000Z')
const OPEN_CARDS = [9001, 9002, 9003]
const OBSERVATIONS_PER_CLOSED_CARD = 40
const SMALL_HISTORY = 10
const LARGE_HISTORY = 60
const AUTO_VACUUM_NONE = 0
const AUTO_VACUUM_INCREMENTAL = 2
const ARCHIVE_EVENTS_TABLE = 'CREATE TABLE events (id INTEGER PRIMARY KEY, ts TEXT, type TEXT NOT NULL, actor TEXT, card_id INTEGER, pr INTEGER, head TEXT, dedupe_key TEXT NOT NULL, payload TEXT NOT NULL, legacy INTEGER NOT NULL DEFAULT 0)'

const roots: string[] = []
const opened: DatabaseSync[] = []

afterEach(() => {
  for (const db of opened.splice(0))
    db.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function hexSha(seed: number): string {
  return seed.toString(16).padStart(40, '0')
}

function lineOf(card: number): string {
  return `#${card} archive [implement/bus/S/cheap/auto] · depends — · blocks —`
}

function admit(db: DatabaseSync, card: number, ts: string = ENDED_AT, source?: string): void {
  const text = `card: ${lineOf(card)}\nbranch: feat/${card}\ntouches: scripts/${card}/**\nwho: shift\n\ndo ${card}\n`
  const [suffix, sourced] = source === undefined ? ['', {}] : [`:${source}`, { source }]
  appendEvent(db, { ts, type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId: card, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${card}${suffix}`, payload: { card: lineOf(card), lane: 'lane-1', depends: [], text, textSha: textSha(text), ...sourced }, legacy: false })
}

function closedCardWithHistory(db: DatabaseSync, card: number): void {
  const pr = card + 100_000
  admit(db, card)
  appendEvent(db, { ts: ENDED_AT, type: CARD_STARTED, actor: 'worker:launch:s1', cardId: card, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${card}`, payload: { session: 's1', worktree: `/trees/${card}`, branch: `feat/${card}` }, legacy: false })
  for (let observed = 0; observed < OBSERVATIONS_PER_CLOSED_CARD; observed += 1)
    appendEvent(db, prObserved(ENDED_AT, { pr, cardId: card, base: 'main', head: hexSha(card * 1000 + observed), branch: `feat/${card}`, mergeable: 'clean', ciFields: { ci: 'green' }, verdictOnHead: null, autoMerge: false, draft: false, bodySha: sha('d') }, null))
  appendEvent(db, prClosed(ENDED_AT, { pr, cardId: card, merged: true, commit: hexSha(card * 1000 + 999), mergedBy: 'bus', mergedAt: ENDED_AT }))
  appendEvent(db, { ts: ENDED_AT, type: CARD_CLOSED, actor: 'worker:close:s1', cardId: card, pr: null, head: null, dedupeKey: `${CARD_CLOSED}:${card}`, payload: { verification: 'run' }, legacy: false })
}

interface Bench {
  db: DatabaseSync
  busPath: string
}

function bench(closedCards: number): Bench {
  const root = mkdtempSync(path.join(tmpdir(), 'live-bus-archive-'))
  roots.push(root)
  const busPath = path.join(root, 'bus.db')
  writeFileSync(busPath, '')
  const db = openBus(busPath)
  opened.push(db)
  for (let card = 1; card <= closedCards; card += 1)
    closedCardWithHistory(db, card)
  for (const card of OPEN_CARDS)
    admit(db, card)
  reduce(db, 'pending', busProjections())
  return { db, busPath }
}

function bytesOf(live: Bench): number {
  live.db.exec('PRAGMA wal_checkpoint(TRUNCATE);')
  return statSync(live.busPath).size
}

function archived(live: Bench, nowMs: number = NOW_MS): ReturnType<typeof archiveClosedCards> {
  const moved = archiveClosedCards(live.db, archivePathOf(live.busPath), cardStandings, nowMs)
  reclaimSpace(live.db)
  return moved
}

function inArchive<T>(live: Bench, read: (archive: DatabaseSync) => T): T {
  const archive = openDatabase(archivePathOf(live.busPath), { readOnly: true })
  try {
    return read(archive)
  }
  finally {
    archive.close()
  }
}

function archiveRowsOf(live: Bench, table: string, card: number): number {
  return inArchive(live, archive => count(archive, `SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name = '${table}'`) === 0 ? 0 : count(archive, `SELECT count(*) AS n FROM ${table} WHERE card_id = ${card}`))
}

function archiveWithTrigger(live: Bench, trigger: string): void {
  const archive = openDatabase(archivePathOf(live.busPath))
  archive.exec(`${ARCHIVE_EVENTS_TABLE}; ${trigger}`)
  archive.close()
}

function liveRowsOf(db: DatabaseSync, card: number): Record<string, number> {
  return Object.fromEntries(CARD_TABLES.map(table => [table, count(db, `SELECT count(*) AS n FROM ${table} WHERE card_id = ${card}`)]))
}

function boardCards(db: DatabaseSync): { id: number, stage: string }[] {
  return (JSON.parse(busJson(db, new Date(NOW_MS))) as { cards: { id: number, stage: string }[] }).cards
}

function unsatisfied(db: DatabaseSync, depends: number[]): number[] {
  return unsatisfiedDependencies(BUS_CONTRACT, db, LAUNCH_BUS.launches(db).dependencyReadings())(depends)
}

function count(db: DatabaseSync, sql: string): number {
  return Number((db.prepare(sql).get() as { n: number }).n)
}

function cardsInTheLiveBus(db: DatabaseSync): number[] {
  return [...new Set(events(db, { withCard: true }).map(row => row.card_id!))].sort((a, b) => a - b)
}

function watched(db: DatabaseSync, seen: number[]): DatabaseSync {
  const recorded = (rows: unknown[]): unknown[] => {
    seen.push(...rows.map(row => (row as { id?: unknown } | undefined)?.id).filter(id => typeof id === 'number'))
    return rows
  }
  const statementOf = (statement: StatementSync): StatementSync => new Proxy(statement, {
    get(target, key) {
      const value = Reflect.get(target, key, target) as unknown
      if (key === 'all')
        return (...args: never[]) => recorded(target.all(...args) as unknown[])
      if (key === 'get')
        return (...args: never[]) => recorded([target.get(...args)])[0]
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
  return new Proxy(db, {
    get(target, key) {
      if (key === 'prepare')
        return (sql: string) => statementOf(target.prepare(sql))
      const value = Reflect.get(target, key, target) as unknown
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

describe('the live bus holds work in flight', () => {
  it('after archiving the live bus holds only open cards and scales with them not with history', () => {
    const small = bench(SMALL_HISTORY)
    const large = bench(LARGE_HISTORY)
    const before = { small: bytesOf(small), large: bytesOf(large) }
    expect([autoVacuumOf(small.db), autoVacuumOf(large.db)]).toEqual([AUTO_VACUUM_NONE, AUTO_VACUUM_NONE])
    convertBusAtStart(small.busPath)
    convertBusAtStart(large.busPath)

    const moved = archived(large)
    archived(small)

    expect(moved.cards).toBe(LARGE_HISTORY)
    expect(cardsInTheLiveBus(large.db)).toEqual(OPEN_CARDS)
    expect(cardsInTheLiveBus(small.db)).toEqual(OPEN_CARDS)
    expect(events(large.db).length).toBe(events(small.db).length)
    expect(before.large).toBeGreaterThan(2 * before.small)
    expect(bytesOf(large)).toBeLessThan(1.2 * bytesOf(small))
    expect(bytesOf(large)).toBeLessThan(before.large / 2)
    expect([autoVacuumOf(small.db), autoVacuumOf(large.db)]).toEqual([AUTO_VACUUM_INCREMENTAL, AUTO_VACUUM_INCREMENTAL])
    expect(count(large.db, 'SELECT freelist_count AS n FROM pragma_freelist_count')).toBe(0)
    expect(archivedCards(archivePathOf(large.busPath)).get(1)).toMatchObject({ card: 1, events: OBSERVATIONS_PER_CLOSED_CARD + 4 })
    expect(archivedEventsOf(archivePathOf(large.busPath), 1).map(row => row.type)).toContain(CARD_CLOSED)
    expect(archived(large)).toEqual({ cards: 0, events: 0 })
  })

  it('a card that ended inside the grace stays in the live bus', () => {
    const live = bench(2)

    expect(archived(live, Date.parse(ENDED_AT))).toEqual({ cards: 0, events: 0 })
    expect(cardsInTheLiveBus(live.db)).toEqual([1, 2, ...OPEN_CARDS])
  })

  it('the reducer folds a new event after the archive moved the closed cards', () => {
    const live = bench(3)
    archived(live)
    appendEvent(live.db, { ts: ENDED_AT, type: CARD_STARTED, actor: 'worker:launch:s2', cardId: OPEN_CARDS[0]!, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${OPEN_CARDS[0]}`, payload: { session: 's2', worktree: `/trees/${OPEN_CARDS[0]}`, branch: `feat/${OPEN_CARDS[0]}` }, legacy: false })

    expect(reduce(live.db, 'pending', busProjections()).rejected).toBe(0)
    expect(() => reduce(live.db, 'rebuild', busProjections())).not.toThrow()
  })

  it('the supervisor step archives once per period and names what it moved', () => {
    const live = bench(2)
    let nowMs = NOW_MS
    const archive = new BusArchive({ db: live.db, file: archivePathOf(live.busPath), standings: cardStandings, now: () => nowMs, prefix: '[test] ' })

    expect(archive.step()).toEqual([`[test] moved ${2 * (OBSERVATIONS_PER_CLOSED_CARD + 4)} events of 2 closed cards into ${archivePathOf(live.busPath)}; the live bus holds open cards and the cursors`])
    nowMs += 1000
    expect(archive.step()).toEqual([])
  })

  it('a dropped card in the archive still reads as dropped for its dependants', () => {
    const live = bench(0)
    admit(live.db, 7001)
    appendEvent(live.db, { ts: ENDED_AT, type: 'card.dropped', actor: 'owner', cardId: 7001, pr: null, head: null, dedupeKey: 'card.dropped:7001', payload: { reason: 'replaced' }, legacy: false })
    reduce(live.db, 'pending', busProjections())
    archived(live)

    expect(cardsInTheLiveBus(live.db)).toEqual(OPEN_CARDS)
    expect(droppedCards(LAUNCH_BUS.launches(live.db)).has(7001)).toBe(true)
    expect(boardCards(live.db).filter(card => card.id === 7001)).toEqual([expect.objectContaining({ id: 7001, stage: 'dropped' })])
  })

  it('an archived card is read with its state and events, and a revive after the archive takes it out of the archived states', () => {
    const live = bench(1)
    admit(live.db, 700)
    appendEvent(live.db, { ts: ENDED_AT, type: CARD_DROPPED, actor: 'policy', cardId: 700, pr: null, head: null, dedupeKey: `${CARD_DROPPED}:700`, payload: { lane: 'dropped', reason: 'superseded' }, legacy: false })
    reduce(live.db, 'pending', busProjections())
    expect(archivedCardOf(live.db, 700)).toBeNull()
    archived(live)

    const [merged] = archivedInState(live.db, 'merged').concat(archivedInState(live.db, 'closed'))
    expect(archivedCardOf(live.db, merged!)?.events.filter(event => event.type === PR_CLOSED)).toMatchObject([{ data: { merged: true } }])
    expect(archivedCardOf(live.db, 700)).toMatchObject({ state: 'dropped', events: [{ type: CARD_ADMITTED }, { type: CARD_DROPPED }] })
    expect(archivedCardOf(live.db, 701)).toBeNull()
    expect(archivedInState(live.db, 'dropped')).toEqual([700])

    appendEvent(live.db, { ts: new Date(NOW_MS + 1).toISOString(), type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId: 700, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:700:revive`, payload: { card: lineOf(700), lane: 'lane-1', depends: [], source: REVIVE_SOURCE }, legacy: false })
    expect(archivedInState(live.db, 'dropped')).toEqual([])
    expect(archivedInState(live.db)).toEqual([merged])
  })

  it('an archived card is read with the merge of its pull request, though that event names no card', () => {
    const live = bench(1)
    admit(live.db, 702)
    appendEvent(live.db, prObserved(ENDED_AT, { pr: 7020, cardId: 702, base: 'main', head: hexSha(7021), branch: 'feat/702', mergeable: 'clean', ciFields: { ci: 'green' }, verdictOnHead: null, autoMerge: false, draft: false, bodySha: sha('d') }, null))
    appendEvent(live.db, { ...prClosed(ENDED_AT, { pr: 7020, cardId: 702, merged: true, commit: hexSha(7020), mergedBy: 'bus', mergedAt: ENDED_AT }), cardId: null })
    appendEvent(live.db, { ts: ENDED_AT, type: CARD_CLOSED, actor: 'worker:close:s1', cardId: 702, pr: null, head: null, dedupeKey: `${CARD_CLOSED}:702`, payload: { verification: 'run' }, legacy: false })
    reduce(live.db, 'pending', busProjections())
    archived(live)

    expect(archivedCardOf(live.db, 702)?.events.map(event => [event.type, event.card_id])).toEqual([[CARD_ADMITTED, 702], [PR_OBSERVED, 702], [PR_CLOSED, null], [CARD_CLOSED, 702]])
  })

  it('a pull request of an archived card is found with its card and its release, and an unknown one is not', () => {
    const live = bench(2)
    appendEvent(live.db, { ts: ENDED_AT, type: PLAN_OPENED, actor: 'owner', cardId: null, pr: null, head: null, dedupeKey: `${PLAN_OPENED}:factory-0.53.0`, payload: { id: 'factory-0.53.0', title: 'Factory 0.53.0', goal: 'the bus reads the nights', plan_file: '/plans/0.53.0.md' }, legacy: false })
    appendEvent(live.db, { ts: ENDED_AT, type: CARD_PLANNED, actor: 'owner', cardId: 1, pr: null, head: null, dedupeKey: `${CARD_PLANNED}:1`, payload: { card: '#1', release: 'factory-0.53.0', request: 1 }, legacy: false })
    reduce(live.db, 'pending', busProjections())
    const owners = (): unknown[] => [100_001, 100_002, 100_003].map(pr => ownerOfPull(live.db, pr))
    const known = [{ card: 1, release: 'factory-0.53.0' }, { card: 2, release: null }, null]
    expect(owners()).toEqual(known)
    archived(live)

    expect(liveRowsOf(live.db, 1)).toMatchObject({ prs: 0, card_releases: 0 })
    expect(owners()).toEqual(known)
  })

  it('the composed watch of the mutations asks GitHub only where a record of the repository says ci', () => {
    const live = bench(1)
    const nights = vi.spyOn(GhCiRuns.prototype, 'artifactsStored').mockReturnValue({ kind: 'read', value: [] })
    const runs = vi.spyOn(GhCiRuns.prototype, 'pullRequestRunOn').mockReturnValue({ kind: 'read', value: null })
    const recorded = (run: string): string => JSON.stringify({ mutations: { run, minutes: 15 } })
    const asks = (records: Record<string, string>): boolean[] => {
      const root = mkdtempSync(path.join(tmpdir(), 'mutations-key-'))
      roots.push(root)
      mkdirSync(path.join(root, '.construct'))
      for (const [file, text] of Object.entries(records))
        writeFileSync(path.join(root, file), text)
      nights.mockClear()
      runs.mockClear()
      mutationSurvivorsWatch(root)(live.db).watch()
      return [runs, nights].map(spy => spy.mock.calls.length > 0)
    }
    const all = [true, true]
    const nothing = [false, false]

    try {
      expect(asks({ [MANIFEST_FILE]: recorded('ci') })).toEqual(all)
      expect(asks({ [ATTACH_RECORD_FILE]: recorded('ci') })).toEqual(all)
      expect(asks({ [MANIFEST_FILE]: '{}', [ATTACH_RECORD_FILE]: recorded('ci') })).toEqual(all)
      expect(asks({ [MANIFEST_FILE]: recorded('off'), [ATTACH_RECORD_FILE]: recorded('ci') })).toEqual(nothing)
      expect(asks({ [ATTACH_RECORD_FILE]: recorded('off') })).toEqual(nothing)
      expect(asks({ [MANIFEST_FILE]: '{' })).toEqual(nothing)
      expect(asks({})).toEqual(nothing)
    }
    finally {
      nights.mockRestore()
      runs.mockRestore()
    }
  })

  it('a new event updates the board and launch candidates without reading events before the cursor', () => {
    const live = bench(5)
    const seen: number[] = []
    const reader = watched(live.db, seen)
    const board = new BuildCursor(cursorReadsOf(reader))
    const first = board.plan(NOW_MS)
    board.built(first, NOW_MS)
    expect([...cardLives(LAUNCH_BUS.launches(reader)).keys()]).toEqual(expect.arrayContaining(OPEN_CARDS))
    const cursor = lastEventId(live.db)
    expect(cardLivesFold(LAUNCH_BUS.launches(reader)).cursor()).toBe(cursor)
    expect(launchableCard(LAUNCH_BUS.launches(live.db), 9100)).toBeNull()

    seen.length = 0
    admit(live.db, 9100, new Date(NOW_MS).toISOString())
    const plan = board.plan(NOW_MS + 1000)
    const lives = cardLives(LAUNCH_BUS.launches(reader))

    expect(plan).toMatchObject({ kind: 'cards', cursor: cursor + 1 })
    expect([...plan.touched]).toEqual([9100])
    expect(lives.get(9100)).toMatchObject({ cardId: 9100, started: false, closed: false })
    expect(cardLivesFold(LAUNCH_BUS.launches(reader)).cursor()).toBe(cursor + 1)
    expect(seen.length).toBeGreaterThan(0)
    expect(seen.every(id => id > cursor)).toBe(true)
    expect(launchableCard(LAUNCH_BUS.launches(live.db), 9100)).not.toBeNull()
  })
})

describe('the one-time conversion at bus start', () => {
  it('bus:run converts the bus once at start, after a dated backup beside it, before the reducer and board threads start', () => {
    const live = bench(2)
    const lines = convertBusAtStart(live.busPath, { now: () => new Date(NOW_MS), prefix: '[test] ' })
    const backups = readdirSync(path.dirname(live.busPath)).filter(file => file.startsWith('bus.db.before-incremental-2026-11-30'))

    expect(lines).toEqual([expect.stringMatching(/^\[test\] converted .* to incremental auto-vacuum once, before any thread started, in \d+\.\d s/)])
    const fresh = openDatabase(live.busPath, { readOnly: true })
    expect(autoVacuumOf(fresh)).toBe(AUTO_VACUUM_INCREMENTAL)
    fresh.close()
    expect(backups).toHaveLength(1)
    expect(convertBusAtStart(live.busPath)).toEqual([])
    const main = readFileSync(path.join(import.meta.dirname, '../../supervisor/run-root.ts'), 'utf8').split('async function main')[1]!
    expect(main.indexOf('convertBusAtStart(')).toBeGreaterThan(0)
    expect(main.indexOf('convertBusAtStart(')).toBeLessThan(main.indexOf('startReducerLoop('))
    expect(main.indexOf('convertBusAtStart(')).toBeLessThan(main.indexOf('startBoardThread('))
    expect(main.indexOf('convertBusAtStart(')).toBeLessThan(main.indexOf('openComposedBus('))
  })

  it('too little free disk or a failed backup skips the conversion, logs why and leaves the bus as it was', () => {
    const live = bench(1)
    const size = bytesOf(live)

    expect(convertBusAtStart(live.busPath, { freeBytes: () => size })).toEqual([expect.stringContaining('is skipped')])
    expect(convertBusAtStart(live.busPath, { freeBytes: () => Math.floor(1.5 * size) })).toEqual([expect.stringContaining('is skipped')])
    expect(convertBusAtStart(live.busPath, { freeBytes: () => 2 * size - 1 })).toEqual([expect.stringContaining('is skipped')])
    expect(convertBusAtStart(live.busPath, { freeBytes: () => 10 * size, backup: (_bus, _from, to) => {
      writeFileSync(to, 'half a copy')
      throw new Error('disk full')
    } })).toEqual([expect.stringContaining('the backup')])
    expect(autoVacuumOf(live.db)).toBe(AUTO_VACUUM_NONE)
    expect(readdirSync(path.dirname(live.busPath)).filter(file => file.includes('before-incremental'))).toEqual([])
    expect(existsSync(live.busPath)).toBe(true)
  })

  it('free disk of exactly twice the bus is enough to convert', () => {
    const live = bench(1)
    const size = bytesOf(live)

    expect(convertBusAtStart(live.busPath, { freeBytes: () => 2 * size })).toEqual([expect.stringContaining('converted')])
    const fresh = openDatabase(live.busPath, { readOnly: true })
    expect(autoVacuumOf(fresh)).toBe(AUTO_VACUUM_INCREMENTAL)
    fresh.close()
  })

  it('the dated backup holds the commits that were still in the write-ahead log', () => {
    const live = bench(1)
    bytesOf(live)
    admit(live.db, 9500)
    expect(statSync(`${live.busPath}-wal`).size).toBeGreaterThan(0)

    expect(convertBusAtStart(live.busPath, { now: () => new Date(NOW_MS) })).toEqual([expect.stringContaining('converted')])
    const backupName = readdirSync(path.dirname(live.busPath)).find(file => file.startsWith('bus.db.before-incremental-') && !file.endsWith('-wal') && !file.endsWith('-shm'))!
    const backup = openDatabase(path.join(path.dirname(live.busPath), backupName))
    try {
      expect(count(backup, 'SELECT count(*) AS n FROM events WHERE card_id = 9500')).toBe(1)
    }
    finally {
      backup.close()
    }
  })

  it('a conversion whose vacuum fails is logged, does not throw, and leaves the bus without incremental auto-vacuum', () => {
    const live = bench(1)
    let lines: string[] = []

    expect(() => {
      lines = convertBusAtStart(live.busPath, { freeBytes: () => Number.MAX_SAFE_INTEGER, backup: (bus, _from, to) => {
        writeFileSync(to, '')
        bus.exec('BEGIN')
      } })
    }).not.toThrow()
    expect(lines).toEqual([expect.stringMatching(/the one-time conversion of .* to incremental auto-vacuum failed: .*VACUUM.*; the bus starts as is/)])
    const fresh = openDatabase(live.busPath, { readOnly: true })
    expect(autoVacuumOf(fresh)).toBe(AUTO_VACUUM_NONE)
    fresh.close()
    expect(autoVacuumOf(live.db)).toBe(AUTO_VACUUM_NONE)
    expect(cardsInTheLiveBus(live.db)).toEqual([1, ...OPEN_CARDS])
  })
})

describe('what the archive keeps live and what still reads it', () => {
  it('a dependency on a card that merged and closed stays satisfied once the card is archived, and a dropped one stays unsatisfied', () => {
    const live = bench(1)
    admit(live.db, 7001)
    appendEvent(live.db, { ts: ENDED_AT, type: 'card.dropped', actor: 'owner', cardId: 7001, pr: null, head: null, dedupeKey: 'card.dropped:7001', payload: { reason: 'replaced' }, legacy: false })
    reduce(live.db, 'pending', busProjections())
    expect(unsatisfied(live.db, [1, 7001])).toEqual([7001])

    expect(archived(live).cards).toBe(2)
    expect(cardsInTheLiveBus(live.db)).toEqual(OPEN_CARDS)
    expect(unsatisfied(live.db, [1, 7001])).toEqual([7001])
  })

  it('the board shows an archived card as settled, read from the archive, and its legacy lines stay in the live bus', () => {
    const live = bench(1)
    appendEvent(live.db, { ts: ENDED_AT, type: 'path', actor: 'legacy', cardId: 1, pr: null, head: null, dedupeKey: 'legacy:path:1', payload: { event: 'path', task: '#1' }, legacy: true })
    archived(live)

    const board = JSON.parse(busJson(live.db, new Date(NOW_MS))) as { cards: { id: number, stage: string }[] }
    expect(board.cards.find(card => card.id === 1)).toMatchObject({ id: 1, stage: 'merged' })
    expect(events(live.db, { card: 1, legacy: true }).map(row => row.type)).toEqual(['path'])
  })

  it('a move whose delete from the live bus fails loses nothing, and the next step finishes it without a second copy', () => {
    const live = bench(2)
    const rowsBefore = liveRowsOf(live.db, 1)
    expect(rowsBefore.cards).toBe(1)
    expect(rowsBefore.prs).toBeGreaterThan(0)
    live.db.exec(`CREATE TRIGGER hold_prs BEFORE DELETE ON main.prs BEGIN SELECT RAISE(ABORT, 'held'); END;`)
    expect(() => archived(live)).toThrow(/held/)
    expect(cardsInTheLiveBus(live.db)).toEqual([1, 2, ...OPEN_CARDS])
    expect(liveRowsOf(live.db, 1)).toEqual(rowsBefore)
    expect(archivedEventsOf(archivePathOf(live.busPath), 1)).toHaveLength(OBSERVATIONS_PER_CLOSED_CARD + 4)
    expect(boardCards(live.db).filter(card => card.id === 1)).toHaveLength(1)

    live.db.exec('DROP TRIGGER hold_prs')
    expect(archived(live).cards).toBe(2)
    expect(cardsInTheLiveBus(live.db)).toEqual(OPEN_CARDS)
    expect(archivedEventsOf(archivePathOf(live.busPath), 1)).toHaveLength(OBSERVATIONS_PER_CLOSED_CARD + 4)
    expect(Object.fromEntries(CARD_TABLES.map(table => [table, archiveRowsOf(live, table, 1)]))).toEqual(rowsBefore)
  })

  it('a copy that fails partway leaves no card rows in the archive and the live bus untouched', () => {
    const live = bench(1)
    const rowsBefore = liveRowsOf(live.db, 1)
    archiveWithTrigger(live, `CREATE TRIGGER hold_closed BEFORE INSERT ON events WHEN NEW.type = '${CARD_CLOSED}' BEGIN SELECT RAISE(ABORT, 'held'); END;`)

    expect(() => archived(live)).toThrow(/held/)
    expect(CARD_TABLES.map(table => archiveRowsOf(live, table, 1))).toEqual(CARD_TABLES.map(() => 0))
    expect(archiveRowsOf(live, 'archived_cards', 1)).toBe(0)
    expect(cardsInTheLiveBus(live.db)).toEqual([1, ...OPEN_CARDS])
    expect(liveRowsOf(live.db, 1)).toEqual(rowsBefore)
  })

  it('an event the archive did not take stays in the live bus', () => {
    const live = bench(1)
    archiveWithTrigger(live, `CREATE TRIGGER skip_observed BEFORE INSERT ON events WHEN NEW.type = '${PR_OBSERVED}' BEGIN SELECT RAISE(IGNORE); END;`)

    expect(archived(live).cards).toBe(1)
    expect(events(live.db, { card: 1, types: [PR_OBSERVED] })).toHaveLength(OBSERVATIONS_PER_CLOSED_CARD)
    expect(events(live.db, { card: 1, types: [CARD_CLOSED] })).toHaveLength(0)
  })

  it('the board page shows archived merged and dropped cards read from the archive', () => {
    const live = bench(0)
    closedCardWithHistory(live.db, 4242)
    admit(live.db, 4343)
    appendEvent(live.db, { ts: ENDED_AT, type: CARD_DROPPED, actor: 'owner', cardId: 4343, pr: null, head: null, dedupeKey: `${CARD_DROPPED}:4343`, payload: { reason: 'replaced' }, legacy: false })
    reduce(live.db, 'pending', busProjections())
    archived(live)

    const written: string[] = []
    expect(printBoard(live.busPath, new Date(NOW_MS), text => written.push(text), path.join(path.dirname(live.busPath), 'handoff.md'), 'html')).toBe(0)
    expect(written.join('')).toMatch(/#4242\b/)
    expect(written.join('')).toMatch(/#4343\b/)
  })

  it('a new launch-live decision re-judges the card lives folded before it', () => {
    const live = bench(0)
    appendEvent(live.db, { ts: ENDED_AT, type: 'admit', actor: 'legacy', cardId: 7100, pr: null, head: null, dedupeKey: 'legacy:admit:7100', payload: { event: 'admit', task: '#7100' }, legacy: true })
    appendEvent(live.db, { ts: ENDED_AT, type: CARD_ADMITTED, actor: 'policy', cardId: 7100, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:7100`, payload: { card: lineOf(7100), lane: 'lane-1', depends: [], admission: 'legacy:admit:7100' }, legacy: false })
    reduce(live.db, 'pending', busProjections())
    expect(cardLives(LAUNCH_BUS.launches(live.db)).get(7100)).toMatchObject({ closed: false })

    recordDecision(live.db, { ts: ENDED_AT, decisionId: 74, text: 'allow-live launch', cards: [] }, DECISION_EVENT_READS)
    reduce(live.db, 'pending', busProjections())
    expect(cardLives(LAUNCH_BUS.launches(live.db)).get(7100)).toMatchObject({ closed: true })
  })

  it('a failure to free space after the move is named as that, not as a failed move, and the tick never rewrites the whole bus', () => {
    const live = bench(1)
    const archive = new BusArchive({ db: live.db, file: archivePathOf(live.busPath), standings: cardStandings, now: () => NOW_MS, prefix: '[test] ', reclaim: () => {
      throw new Error('database is locked')
    } })

    const lines = archive.step()
    expect(lines).toHaveLength(2)
    expect(lines[1]).toContain('freeing their space in the live bus failed: database is locked')
    expect(lines.join('\n')).not.toContain('archiving closed cards')
    expect(cardsInTheLiveBus(live.db)).toEqual(OPEN_CARDS)
    const executed: string[] = []
    const recording = new Proxy(live.db, { get: (target, key) => key === 'exec' ? (sql: string) => executed.push(sql) && target.exec(sql) : (Reflect.get(target, key, target) as { bind: (to: unknown) => unknown }).bind(target) })
    expect(autoVacuumOf(live.db)).toBe(AUTO_VACUUM_NONE)
    reclaimSpace(recording)
    reclaimSpace(recording)
    expect(autoVacuumOf(live.db)).toBe(AUTO_VACUUM_NONE)
    expect(executed.join(' ')).not.toMatch(/\bvacuum\b/i)
  })

  it('a card with an open pull request, an open owner wait or a live task stays in the live bus', () => {
    const live = bench(3)
    admit(live.db, 8001)
    appendEvent(live.db, prObserved(ENDED_AT, { pr: 8555, cardId: 8001, base: 'main', head: hexSha(8555), branch: 'feat/8001', mergeable: 'clean', ciFields: { ci: 'green' }, verdictOnHead: null, autoMerge: false, draft: false, bodySha: sha('d') }, null))
    appendEvent(live.db, { ts: ENDED_AT, type: CARD_CLOSED, actor: 'worker:close:s1', cardId: 8001, pr: null, head: null, dedupeKey: `${CARD_CLOSED}:8001`, payload: { verification: 'run' }, legacy: false })
    openBusWait(live.db, [], ENDED_AT, 'owner', { need: 'decision', text: 'keep 2', card: 2, request: 1 })
    appendEvent(live.db, { ts: ENDED_AT, type: TASK_ENQUEUED, actor: 'policy', cardId: 3, pr: null, head: null, dedupeKey: `${TASK_ENQUEUED}:launch:3:-:-`, payload: { task_key: 'launch:3:-:-', queue: 'launch' }, legacy: false })
    reduce(live.db, 'pending', busProjections())
    expect(cardStandings(live.db).filter(each => [1, 2, 3, 8001].includes(each.card)).map(each => [each.card, each.state, each.openPr, each.openWait])).toEqual([[1, 'closed', false, false], [2, 'closed', false, true], [3, 'closed', false, false], [8001, 'in_review', true, false]])
    const closedWithAnOpenPr = { card: 1, state: 'closed', prs: [100001, 100777], openPr: true, openWait: false }
    expect(closedCardsToArchive(live.db, () => [closedWithAnOpenPr], NOW_MS)).toEqual([])
    expect(closedCardsToArchive(live.db, () => [{ ...closedWithAnOpenPr, openPr: false }], NOW_MS).map(card => card.card)).toEqual([1])

    expect(archived(live)).toEqual({ cards: 1, events: OBSERVATIONS_PER_CLOSED_CARD + 4 })
    expect(cardsInTheLiveBus(live.db)).toEqual([2, 3, 8001, ...OPEN_CARDS])
  })

  it('owner waits and events a live row references stay live, the bus stays append-only, and no dirty or snapshot row of a moved card is left', () => {
    const live = bench(1)
    const waitId = openBusWait(live.db, [], ENDED_AT, 'owner', { need: 'decision', text: 'about 1', card: 1, request: 1 })
    appendEvent(live.db, { ts: ENDED_AT, type: OWNER_WAIT_CLOSED, actor: 'owner', cardId: 1, pr: null, head: null, dedupeKey: `${OWNER_WAIT_CLOSED}:${waitId}`, payload: { id: waitId, by: 'owner' }, legacy: false })
    reduce(live.db, 'pending', busProjections())
    const closedAt = events(live.db, { types: [CARD_CLOSED], card: 1 })[0]!.id
    live.db.exec(`CREATE TABLE pins (event_id INTEGER REFERENCES events(id)); INSERT INTO pins VALUES (${closedAt});`)

    expect(archived(live).cards).toBe(1)
    expect(events(live.db, { card: 1 }).map(row => row.type).filter(type => type !== CARD_CLOSED)).toEqual(expect.arrayContaining([OWNER_WAIT_OPENED, OWNER_WAIT_CLOSED]))
    expect(events(live.db, { card: 1 }).map(row => row.id)).toContain(closedAt)
    appendEvent(live.db, { ts: ENDED_AT, type: 'path', actor: 'legacy', cardId: null, pr: null, head: null, dedupeKey: 'legacy:path:unreferenced', payload: { event: 'path' }, legacy: true })
    const unreferenced = lastEventId(live.db)
    expect(() => live.db.exec(`DELETE FROM events WHERE id = ${unreferenced}`)).toThrow(/append-only|no_delete|events/i)
    expect(count(live.db, 'SELECT count(*) AS n FROM projection_dirty')).toBe(0)
    for (const table of CARD_TABLES) {
      const snapshot = `${table}_snapshot`
      if (count(live.db, `SELECT count(*) AS n FROM sqlite_master WHERE name = '${snapshot}'`) > 0)
        expect(count(live.db, `SELECT count(*) AS n FROM ${snapshot} WHERE card_id = 1`)).toBe(0)
    }
  })

  it('an open mutation record outlives the archive of its card and a full rebuild', () => {
    const live = bench(2)
    const mutations = mutationRepositoryOf(live.db, { appendEvent, rows: mutationRowsOf })
    const survivor = { file: 'src/a.ts', line: 3, operator: 'code:===', source: '===', replacement: '!==', card: 1, pr: 100_001, release: null, module: null }
    const back = { ...survivor, file: 'src/b.ts' }
    for (const each of [survivor, back])
      mutations.survived(ENDED_AT, 'policy', hexSha(1), each)
    mutations.killed(ENDED_AT, 'policy', hexSha(2), mutationIdOf(back))
    mutations.survived(ENDED_AT, 'policy', hexSha(3), back)
    mutations.gone(ENDED_AT, 'policy', hexSha(4), mutationIdOf(back))
    const unchecked = { ...survivor, file: 'src/c.ts', reason: 'no test loads its file' }
    mutations.unchecked(ENDED_AT, 'policy', hexSha(1), unchecked, 42)
    reduce(live.db, 'pending', busProjections())
    const before = [survivor, back].map(each => mutations.record(mutationIdOf(each)))

    expect(archived(live).cards).toBe(2)
    expect(reduce(live.db, 'rebuild', busProjections()).rejected).toBe(0)
    expect(before).toMatchObject([{ state: 'open' }, { state: 'gone' }])
    expect([survivor, back].map(each => mutations.record(mutationIdOf(each)))).toEqual(before)
    expect(mutations.openRecords()).toEqual([{ contract: 2, ...survivor, state: 'open', reason: null }])
    expect(mutations.uncheckedRecords()).toEqual([{ contract: 2, ...unchecked, state: 'unchecked' }])
  })

  it('the step waits a whole period before it archives a card that ended since the last step', () => {
    const live = bench(1)
    let nowMs = NOW_MS
    const archive = new BusArchive({ db: live.db, file: archivePathOf(live.busPath), standings: cardStandings, now: () => nowMs, prefix: '[test] ' })
    expect(archive.step()).toHaveLength(1)
    closedCardWithHistory(live.db, 2)
    reduce(live.db, 'pending', busProjections())

    nowMs += 1000
    expect(archive.step()).toEqual([])
    expect(cardsInTheLiveBus(live.db)).toEqual([2, ...OPEN_CARDS])
    nowMs += ARCHIVE_EVERY_MS
    expect(archive.step()).toHaveLength(1)
    expect(cardsInTheLiveBus(live.db)).toEqual(OPEN_CARDS)
  })

  it('a caller that changes the card lives it got does not change what the next reader gets', () => {
    const live = bench(0)
    const first = cardLives(LAUNCH_BUS.launches(live.db))
    first.delete(OPEN_CARDS[0]!)
    first.get(OPEN_CARDS[1]!)!.closed = true

    const again = cardLives(LAUNCH_BUS.launches(live.db))
    expect(again.has(OPEN_CARDS[0]!)).toBe(true)
    expect(again.get(OPEN_CARDS[1]!)!.closed).toBe(false)
  })
})

const DROPPED_AT = '2026-11-04T11:00:00.000Z'
const AFTER_THE_ARCHIVE = '2026-12-01T10:00:00.000Z'
const OPEN = 9001
const MERGED = 100
const DROPPED = 200
const DROPPED_PR = 100_200
const AMENDED_THEN_DROPPED = 300
const UNKNOWN = 777_777
const OLD_VERSION = 11
const RULES_MARK = `projection = 'rebuild_rules'`
const BEFORE_THE_REBUILD = { cards: [`${OPEN}:queued`], decisions: [3, 4, 5, 6], waits: ['still open'], prs: [] }

function reduced(db: DatabaseSync, scope: 'pending' | 'rebuild' = 'pending'): ReturnType<typeof reduce> {
  const count = reduce(db, scope, busProjections())
  expireDecisions(decisionsOfTheBus(db), new Date(NOW_MS))
  reduce(db, 'pending', busProjections())
  return count
}

function startWithAPr(db: DatabaseSync, card: number): void {
  appendEvent(db, { ts: ENDED_AT, type: CARD_STARTED, actor: 'worker:launch:s1', cardId: card, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${card}`, payload: { session: 's1', worktree: `/trees/${card}`, branch: `feat/${card}` }, legacy: false })
  appendEvent(db, prObserved(ENDED_AT, { pr: card + 100_000, cardId: card, base: 'main', head: sha('a'), branch: `feat/${card}`, mergeable: 'clean', ciFields: { ci: 'green' }, verdictOnHead: null, autoMerge: false, draft: false, bodySha: sha('d') }, null))
}

function closePr(db: DatabaseSync, card: number, merged: boolean): void {
  appendEvent(db, prClosed(ENDED_AT, { pr: card + 100_000, cardId: card, merged, commit: merged ? sha('b') : null, mergedBy: merged ? 'bus' : null, mergedAt: merged ? ENDED_AT : null }))
}

function drop(db: DatabaseSync, card: number): void {
  appendEvent(db, { ts: DROPPED_AT, type: CARD_DROPPED, actor: 'owner', cardId: card, pr: null, head: null, dedupeKey: `${CARD_DROPPED}:${card}`, payload: { reason: 'replaced' }, legacy: false })
}

function ask(db: DatabaseSync, text: string, about: { card?: number, pr?: number, command?: string }, ts: string = ENDED_AT): string {
  return openBusWait(db, [], ts, 'owner', { need: 'decision', text, request: 1, ...about })
}

function answerWait(db: DatabaseSync, id: string, answer: string): void {
  appendEvent(db, { ts: ENDED_AT, type: OWNER_WAIT_CLOSED, actor: 'owner', cardId: null, pr: null, head: null, dedupeKey: `${OWNER_WAIT_CLOSED}:${id}:1`, payload: { id, answer }, legacy: false })
}

function decide(db: DatabaseSync, decisionId: number, cards: number[], text = 'go on', ts: string = ENDED_AT): void {
  recordDecision(db, { ts, decisionId, text, cards }, DECISION_EVENT_READS)
}

function emptyBus(): Bench {
  const root = mkdtempSync(path.join(tmpdir(), 'rebuild-brings-nothing-back-'))
  roots.push(root)
  const busPath = path.join(root, 'bus.db')
  const db = openBus(busPath)
  opened.push(db)
  return { db, busPath }
}

function busWithEndedCardsInTheArchive(): Bench {
  const live = emptyBus()
  const { db } = live
  for (const card of [MERGED, DROPPED, AMENDED_THEN_DROPPED, OPEN])
    admit(db, card)
  startWithAPr(db, MERGED)
  startWithAPr(db, DROPPED)
  decide(db, 1, [MERGED])
  decide(db, 2, [DROPPED, MERGED], `about #${DROPPED}`)
  decide(db, 3, [OPEN])
  decide(db, 4, [UNKNOWN])
  decide(db, 5, [MERGED], `#${OPEN} waits for it`)
  decide(db, 6, [])
  decide(db, 9, [AMENDED_THEN_DROPPED])
  ask(db, 'which way', { card: MERGED })
  ask(db, 'amend it', { card: AMENDED_THEN_DROPPED, command: `${ADMIT_COMMAND} ${AMENDED_THEN_DROPPED}` })
  reduced(db)
  admit(db, AMENDED_THEN_DROPPED, ENDED_AT, AMEND_SOURCE)
  ask(db, 'about the pull request', { pr: DROPPED_PR, command: 'look' })
  ask(db, 'keep it', { card: DROPPED, command: 'keep' })
  ask(db, 'still open', { card: OPEN, command: 'open' })
  reduced(db)
  closePr(db, MERGED, true)
  appendEvent(db, { ts: ENDED_AT, type: CARD_CLOSED, actor: 'worker:close:s1', cardId: MERGED, pr: null, head: null, dedupeKey: `${CARD_CLOSED}:${MERGED}`, payload: { verification: 'run' }, legacy: false })
  closePr(db, DROPPED, false)
  drop(db, DROPPED)
  drop(db, AMENDED_THEN_DROPPED)
  reduced(db)
  expect(archived(live).cards).toBe(3)
  return live
}

function asVersion11({ db }: Bench): void {
  db.exec(`DROP TABLE mutation_records; DROP TABLE mutation_records_snapshot; DELETE FROM projection_watermarks WHERE ${RULES_MARK}; ${BUS_VERSION_RECORD} = ${OLD_VERSION};`)
}

function damaged({ db }: Bench): void {
  const cameBack = events(db, { card: AMENDED_THEN_DROPPED, types: [CARD_ADMITTED] })[0]!.id
  for (const suffix of ['', '_snapshot']) {
    db.exec(`INSERT INTO cards${suffix} (card_id, state, event_id) VALUES (${AMENDED_THEN_DROPPED}, 'queued', ${cameBack})`)
    db.exec(`INSERT INTO decisions${suffix} (decision_id, text, scope, source, event_id) VALUES (1, 'go on', '[${MERGED}]', 'owner', ${cameBack}); UPDATE owner_waits${suffix} SET state = 'open', answer = NULL`)
  }
  db.exec(`DELETE FROM projection_dirty; DELETE FROM projection_watermarks WHERE ${RULES_MARK}`)
}

function closeBench(live: Bench): void {
  live.db.close()
  opened.splice(opened.indexOf(live.db), 1)
}

function busOfAnEarlierVersion(archivedDecisions: number[]): Bench {
  const live = emptyBus()
  for (const decisionId of [1, 2, 3])
    decide(live.db, decisionId, [])
  reduced(live.db)
  live.db.exec(`ALTER TABLE decisions ADD COLUMN state TEXT NOT NULL DEFAULT 'in-force'; UPDATE decisions SET state = 'archived' WHERE decision_id IN (${archivedDecisions.join(', ')})`)
  return live
}

function columnsOfDecisions(db: DatabaseSync): unknown[] {
  return valuesOf(db, `SELECT name FROM pragma_table_info('decisions') ORDER BY cid`)
}

function startedAgain(live: Bench): Bench {
  live.db.close()
  opened.splice(opened.indexOf(live.db), 1)
  const db = openBus(live.busPath)
  opened.push(db)
  reduced(db)
  return { ...live, db }
}

function valuesOf(db: DatabaseSync, sql: string): unknown[] {
  return db.prepare(sql).all().map(row => Object.values(row)[0])
}

function setsOf({ db }: Bench): Record<'cards' | 'decisions' | 'waits' | 'prs', unknown[]> {
  return {
    cards: valuesOf(db, `SELECT card_id || ':' || state FROM cards ORDER BY card_id`),
    decisions: valuesOf(db, 'SELECT decision_id FROM decisions ORDER BY decision_id'),
    waits: valuesOf(db, `SELECT text FROM owner_waits WHERE state = 'open' ORDER BY id`),
    prs: valuesOf(db, 'SELECT pr FROM prs ORDER BY pr'),
  }
}

describe('a rebuild of the projections brings nothing ended back', () => {
  it('a bus of version 11 with an archive has the same open cards, decisions in force and open waits after the upgrade', () => {
    const live = busWithEndedCardsInTheArchive()
    expect(setsOf(live)).toEqual(BEFORE_THE_REBUILD)
    asVersion11(live)

    const after = startedAgain(live)
    expect(setsOf(after)).toEqual(BEFORE_THE_REBUILD)
    expect(events(after.db, { types: [REJECTED] })).toEqual([])
  })

  it('a dropped card that moved to the archive does not return to queued, on a damaged bus either', () => {
    const live = busWithEndedCardsInTheArchive()
    expect(events(live.db, { card: AMENDED_THEN_DROPPED, types: [CARD_ADMITTED, CARD_DROPPED] }).map(event => [event.type, event.data?.source])).toEqual([[CARD_ADMITTED, AMEND_SOURCE]])
    expect(reduced(live.db, 'rebuild').rejected).toBe(0)
    expect(setsOf(live).cards).toEqual(BEFORE_THE_REBUILD.cards)
    expect(valuesOf(live.db, 'SELECT card_id FROM card_bodies')).toEqual([OPEN])

    damaged(live)
    expect(setsOf(live).cards).toEqual([`${AMENDED_THEN_DROPPED}:queued`, `${OPEN}:queued`])
    expect(setsOf(startedAgain(live)).cards).toEqual(BEFORE_THE_REBUILD.cards)
  })

  it('a decision on an archived card does not return to force, while one on a number nobody knows stays in force', () => {
    const live = busWithEndedCardsInTheArchive()
    reduced(live.db, 'rebuild')
    expect(setsOf(live).decisions).toEqual(BEFORE_THE_REBUILD.decisions)

    drop(live.db, OPEN)
    reduced(live.db)
    expect(setsOf(live).decisions).toEqual([4, 6])
    reduced(live.db, 'rebuild')
    expect(setsOf(live).decisions).toEqual([4, 6])
  })

  it('a bus whose table still holds archived decisions loses them once when the supervisor opens it', () => {
    const live = emptyBus()
    for (const decisionId of [1, 2, 3])
      decide(live.db, decisionId, [])
    reduced(live.db)
    live.db.exec(`ALTER TABLE decisions ADD COLUMN state TEXT NOT NULL DEFAULT 'in-force'; UPDATE decisions SET state = 'archived' WHERE decision_id < 3`)
    live.db.close()
    opened.splice(opened.indexOf(live.db), 1)

    for (const _start of ['first', 'second']) {
      const db = SUPERVISOR_BUS.openBus(live.busPath)
      expect(valuesOf(db, 'SELECT decision_id FROM decisions')).toEqual([3])
      reduced(db)
      reduced(db, 'rebuild')
      expect(valuesOf(db, 'SELECT decision_id FROM decisions')).toEqual([3])
      expect(events(db, { types: [DECISION_EXPIRED] }).map(event => event.data)).toEqual([1, 2].map(decision_id => ({ decision_id, reason: 'archived' })))
      db.close()
    }
  })

  it('an upgraded bus has the columns of this code and its replay matches it', () => {
    const live = busOfAnEarlierVersion([1, 2])
    const born = columnsOfDecisions(emptyBus().db)
    expect(columnsOfDecisions(live.db)).not.toEqual(born)
    closeBench(live)

    const first = SUPERVISOR_BUS.openBus(live.busPath)
    opened.push(first)
    expect(columnsOfDecisions(first)).toEqual(born)
    expect(valuesOf(first, 'SELECT decision_id FROM decisions')).toEqual([3])
    expect(events(first, { types: [DECISION_EXPIRED] }).map(event => event.data)).toEqual([1, 2].map(decision_id => ({ decision_id, reason: 'archived' })))
    reduced(first)
    expect(valuesOf(first, 'SELECT decision_id FROM decisions')).toEqual([3])
    expect(replayDifferences(first, busProjections()).differences).toEqual([])
    const [dump, last] = [projectionDump(first), lastEventId(first)]

    const second = SUPERVISOR_BUS.openBus(live.busPath)
    opened.push(second)
    expect([columnsOfDecisions(second), projectionDump(second), lastEventId(second)]).toEqual([born, dump, last])
  })

  it('an upgraded bus with no archived decision loses the old column too', () => {
    const live = busOfAnEarlierVersion([])
    closeBench(live)

    const db = SUPERVISOR_BUS.openBus(live.busPath)
    opened.push(db)
    expect(columnsOfDecisions(db)).toEqual(columnsOfDecisions(emptyBus().db))
    expect(events(db, { types: [DECISION_EXPIRED] })).toEqual([])
    reduced(db)
    expect(valuesOf(db, 'SELECT decision_id FROM decisions')).toEqual([1, 2, 3])
    expect(replayDifferences(db, busProjections()).differences).toEqual([])
  })

  it('the code of a linked worktree leaves the old column of the live bus to main', () => {
    const live = busOfAnEarlierVersion([])
    closeBench(live)
    const home = path.dirname(live.busPath)
    const busPath = machineBusPath(home)
    const [main, linked] = [path.join(home, 'main'), path.join(home, 'linked')]
    for (const dir of [path.dirname(busPath), path.join(main, '.git'), linked])
      mkdirSync(dir, { recursive: true })
    renameSync(live.busPath, busPath)
    writeFileSync(path.join(linked, '.git'), 'gitdir: elsewhere')
    const columnsOpenedFrom = (codeDir: string): unknown[] => {
      const db = SUPERVISOR_BUS.openBus(busPath, { home, codeDir })
      opened.push(db)
      return columnsOfDecisions(db)
    }

    expect(columnsOpenedFrom(linked)).toContain('state')
    expect(columnsOpenedFrom(main)).not.toContain('state')
  })

  it('a closed wait of an archived card, or of the pull request of a dropped one, does not open again', () => {
    const live = busWithEndedCardsInTheArchive()
    const late = ask(live.db, 'asked after the archive', { card: DROPPED, pr: DROPPED_PR, command: 'late' }, AFTER_THE_ARCHIVE)
    reduced(live.db)
    const waits = ['still open', 'asked after the archive']
    expect(setsOf(live).waits).toEqual(waits)

    reduced(live.db, 'rebuild')
    expect(setsOf(live).waits).toEqual(waits)
    expect(valuesOf(live.db, `SELECT answer FROM owner_waits WHERE text = 'about the pull request'`)).toEqual([`card #${DROPPED} dropped`])

    answerWait(live.db, late, 'done')
    expect(reduced(live.db).rejected).toBe(0)
    expect(setsOf(live).waits).toEqual(['still open'])
  })

  it('the first start repairs a damaged bus and the second start rebuilds nothing and changes nothing', () => {
    const live = busWithEndedCardsInTheArchive()
    damaged(live)
    expect(setsOf(live)).not.toEqual(BEFORE_THE_REBUILD)

    const first = startedAgain(live)
    expect(setsOf(first)).toEqual(BEFORE_THE_REBUILD)
    expect(valuesOf(first.db, `SELECT through_event_id FROM projection_watermarks WHERE ${RULES_MARK}`)).toEqual([REBUILD_RULES])
    expect(watermarkRows(first.db).map(row => Number(row.through_event_id)).filter(through => through !== lastEventId(first.db))).toEqual([])

    const [dump, last] = [projectionDump(first.db), lastEventId(first.db)]
    const exec = vi.spyOn(first.db, 'exec')
    expect(reduced(first.db)).toEqual({ applied: 0, rejected: 0 })
    expect(exec.mock.calls.filter(([sql]) => sql.startsWith('CREATE TEMP TABLE'))).toEqual([])
    expect([projectionDump(first.db), lastEventId(first.db)]).toEqual([dump, last])
  })

  it('a bus of the previous rules loses the row of the retired Operator on its first start, and the replay matches', () => {
    const live = emptyBus()
    for (const role of ['miko', 'operator'])
      appendEvent(live.db, { ts: ENDED_AT, type: ROLE_STOPPED, actor: `worker:${role}:7`, cardId: null, pr: null, head: null, dedupeKey: `${ROLE_STOPPED}:${role}`, payload: { role, handoff: `/handoff/${role}.md`, status: 'CONTINUE', reason: 'context', raised: false }, legacy: false })
    reduced(live.db)
    for (const suffix of ['', '_snapshot'])
      live.db.exec(`INSERT INTO roles${suffix} (role, handoff, status, reason, state, event_id) VALUES ('operator', '/handoff/operator.md', 'CONTINUE', 'context', 'stopped', ${lastEventId(live.db)})`)
    live.db.exec(`DELETE FROM projection_dirty; UPDATE projection_watermarks SET through_event_id = 2 WHERE ${RULES_MARK}`)
    expect(valuesOf(live.db, 'SELECT role FROM roles ORDER BY role')).toEqual(['miko', 'operator'])

    const { db } = startedAgain(live)
    expect(valuesOf(db, 'SELECT role FROM roles')).toEqual(['miko'])
    expect(events(db, { types: [REJECTED] })).toEqual([])
    expect(replayDifferences(db, busProjections()).differences).toEqual([])
  })
})

describe('what the archive decides and what the table decides', () => {
  it('a wait answered by a recorded closing keeps that answer through a rebuild, with no rejection', () => {
    const live = emptyBus()
    admit(live.db, DROPPED)
    answerWait(live.db, ask(live.db, 'which', { card: DROPPED }), 'the left one')
    drop(live.db, DROPPED)
    reduced(live.db)
    expect(archived(live).cards).toBe(1)

    expect(reduced(live.db, 'rebuild').rejected).toBe(0)
    expect(valuesOf(live.db, 'SELECT answer FROM owner_waits')).toEqual(['the left one'])
  })

  it('a card revived after the archive stays in the table, its new decision stays in force and its old one stays spent', () => {
    const live = busWithEndedCardsInTheArchive()
    admit(live.db, DROPPED, AFTER_THE_ARCHIVE, REVIVE_SOURCE)
    decide(live.db, 7, [DROPPED], 'again', AFTER_THE_ARCHIVE)
    reduced(live.db)
    const before = setsOf(live)
    expect(before.cards).toEqual([`${DROPPED}:queued`, `${OPEN}:queued`])
    expect(before.decisions).toEqual([3, 4, 5, 6, 7])

    reduced(live.db, 'rebuild')
    expect(setsOf(live)).toEqual(before)
  })

  it('an ordinary reduce asks the archive for a card its table lost, so a decision shared with an archived card is spent when the other card ends', () => {
    const live = busWithEndedCardsInTheArchive()
    decide(live.db, 8, [MERGED, OPEN], 'both', AFTER_THE_ARCHIVE)
    reduced(live.db)
    expect(setsOf(live).decisions).toContain(8)
    drop(live.db, OPEN)
    reduced(live.db)
    expect(setsOf(live).decisions).toEqual([4, 6])
  })

  it('a card the archiver moves between the folds and the publishing is left out too, with its decision and its wait', () => {
    const live = emptyBus()
    for (const card of [DROPPED, OPEN])
      admit(live.db, card)
    decide(live.db, 1, [DROPPED])
    ask(live.db, 'which', { card: DROPPED })
    reduced(live.db)
    const archive = openDatabase(archivePathOf(live.busPath))
    opened.push(archive)
    archive.exec(`${ARCHIVE_EVENTS_TABLE}; CREATE TABLE archived_cards (card_id INTEGER PRIMARY KEY, state TEXT NOT NULL, pr INTEGER, events INTEGER NOT NULL, archived_at TEXT NOT NULL)`)
    const projections = busProjections()
    const opening = projections.folds.flatMap(folds => folds[OWNER_WAIT_OPENED] ?? []).at(-1)!
    reduce(live.db, 'rebuild', { ...projections, folds: [...projections.folds, { [OWNER_WAIT_OPENED]: (db, event) => {
      opening(db, event)
      archive.exec(`INSERT INTO archived_cards VALUES (${DROPPED}, 'dropped', NULL, 1, '${new Date(NOW_MS).toISOString()}')`)
    } }] })

    expect(setsOf(live)).toEqual({ cards: [`${OPEN}:queued`], decisions: [1], waits: [], prs: [] })
    reduced(live.db)
    expect(setsOf(live).decisions).toEqual([])
  })

  it('a rebuild reads the archive index once for its folds and once to publish', () => {
    const live = busWithEndedCardsInTheArchive()
    const prepare = vi.spyOn(live.db, 'prepare')
    reduce(live.db, 'rebuild', busProjections())
    expect(prepare.mock.calls.filter(([sql]) => sql.includes('AS revived'))).toHaveLength(2)
  })
})
