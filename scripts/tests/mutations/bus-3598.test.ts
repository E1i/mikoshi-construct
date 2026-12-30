/* eslint-disable test/prefer-lowercase-title -- card #3598 asks each title to be the id of its mutation */
import type { DatabaseSync } from 'node:sqlite'
import type { BusEvent } from '../../core/db.js'
import type { Failure } from '../../core/lease.js'
import type { Projections } from '../../core/reducer.js'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { busCardReads, REBUILD_RULES_MARK } from '../../core/bus-readings.js'
import { appendEvent, busStartedTree, closeOwnerWait, openBus, openOwnerWait, readOnlyBusPortAt } from '../../core/db.js'
import { EITHER_JOURNAL, events, lastPer, latestPrInTheBus } from '../../core/events-query.js'
import { BOARD_ALARM, CARD_DROPPED, CARD_STARTED, PR_OBSERVED, SESSION_HEARTBEAT, TASK_FAILED } from '../../core/events/events.js'
import { machineBusPath } from '../../core/layout/bus-path.js'
import { failTask, LEASE_NOT_RECORDED, leaseQueued } from '../../core/lease.js'
import { cursorAt, matchingEvents } from '../../core/node-readings.js'
import { ownerMergeQuestion } from '../../core/ports/bus-questions.js'
import { keyOf, queueTask } from '../../core/queue.js'
import { reduce } from '../../core/reducer.js'
import { openDatabase } from '../../core/sqlite.js'
import { markReduced } from '../../core/watermark.js'

vi.mock('../../core/sqlite.js', { spy: true })

const CARD = 7
const PR = 70
const HEAD = 'a'.repeat(40)
const TS = '2026-12-01T00:00:00.000Z'
const OWNER = 'owner'
const WORKER = 'worker:merge:s1'
const WORKTREE = '/trees/7'
const SILENT_MS = 60_000
const RULES_OF_THE_STANDING_SNAPSHOT = 3
const UPDATE_TASK = { queue: 'update', cardId: CARD, pr: PR, head: HEAD } as const
const MERGE_TASK = { queue: 'merge', cardId: CARD, pr: PR, head: HEAD } as const

const roots: string[] = []
const opened: DatabaseSync[] = []

afterEach(() => {
  for (const db of opened.splice(0))
    db.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function scratchDir(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'bus-3598-'))
  roots.push(root)
  return root
}

function closedAfterTheTest(db: DatabaseSync): DatabaseSync {
  opened.push(db)
  return db
}

function memoryBus(): DatabaseSync {
  return closedAfterTheTest(openBus(':memory:'))
}

function eventOf(type: string, fields: Partial<BusEvent> = {}): BusEvent {
  return { ts: TS, type, actor: OWNER, cardId: null, pr: null, head: null, dedupeKey: type, payload: {}, legacy: false, ...fields }
}

function busFileWithAStartedCard(): { file: string, db: DatabaseSync } {
  const file = path.join(scratchDir(), 'bus.db')
  const db = closedAfterTheTest(openBus(file))
  appendEvent(db, eventOf(CARD_STARTED, { cardId: CARD, payload: { worktree: WORKTREE } }))
  return { file, db }
}

function databasesOpenedBy(work: () => void): DatabaseSync[] {
  vi.mocked(openDatabase).mockClear()
  work()
  return vi.mocked(openDatabase).mock.results.map(result => result.value as DatabaseSync)
}

function alarmOfALeaseTheTaskRowDoesNotShow(): ReturnType<typeof events> {
  const db = memoryBus()
  queueTask(db, TS, UPDATE_TASK)
  leaseQueued(db, TS, keyOf(UPDATE_TASK), WORKER)
  db.exec(`UPDATE tasks SET state = 'queued', lease_gen = 0`)
  expect(leaseQueued(db, TS, keyOf(UPDATE_TASK), WORKER)).toBeNull()
  return events(db, { types: [BOARD_ALARM] })
}

function mergeFailureBesideAQueuedUpdate(failure: Pick<Failure, 'reason' | 'behind'>): unknown {
  const db = memoryBus()
  queueTask(db, TS, UPDATE_TASK)
  queueTask(db, TS, MERGE_TASK)
  failTask(db, { appendedOnCard: appendEvent }, TS, leaseQueued(db, TS, keyOf(MERGE_TASK), WORKER)!, { ...failure, withdraw: false }, SILENT_MS)
  expect(events(db, { types: [TASK_FAILED] })).toHaveLength(1)
  return db.prepare('SELECT failures FROM tasks WHERE task_key = ?').get(keyOf(MERGE_TASK))
}

it('Mcaa1f2b9b81c9b3c4d151d4d82f96f44bc4c70f1729a7da239f5c1a5b23c70ac', () => {
  const db = memoryBus()
  const projections: Projections = { folds: [{ [CARD_DROPPED]: () => {} }], incremental: [] }
  appendEvent(db, eventOf(CARD_DROPPED, { cardId: CARD }))
  expect(reduce(db, 'rebuild', projections).applied).toBe(1)
  markReduced(db, REBUILD_RULES_MARK, RULES_OF_THE_STANDING_SNAPSHOT)
  expect(reduce(db, 'pending', projections).applied).toBe(0)
})

it('Ma84eff3c000b354b40d1e923c7ef995a4cafcf1d0f74e4060c2e9b33ba11c56e', () => {
  const db = memoryBus()
  appendEvent(db, eventOf(SESSION_HEARTBEAT, { cardId: CARD, legacy: true }))
  expect(busCardReads(db).latestSessionHeartbeat(CARD)).toMatchObject({ card_id: CARD, legacy: true })
})

it('Mf545ffd031ad549aea8bb009788cfdf52da2542f026ae5bbd2389604767e2e30', () => {
  const { file } = busFileWithAStartedCard()
  const read = readOnlyBusPortAt(file)
  expect(read(0, db => events(db).length)).toBe(1)
  expect(() => read(undefined, db => db.exec('DELETE FROM heartbeats'))).toThrow('attempt to write a readonly database')
})

it('Me96f167016692d132eee8b78049fb1d8a9f672998d85e1e6aa9cd4c708ade807', () => {
  const { file } = busFileWithAStartedCard()
  const leftByADeadWriter = path.join(scratchDir(), 'bus.db')
  copyFileSync(file, leftByADeadWriter)
  copyFileSync(`${file}-wal`, `${leftByADeadWriter}-wal`)
  expect(busStartedTree(leftByADeadWriter, String(CARD))).toBe(WORKTREE)
  expect(existsSync(`${leftByADeadWriter}-wal`)).toBe(true)
})

it('Ma7337c7b10621752b32cb34b539b8611527c667d0b55ff42dd7938616d4ef55b', () => {
  const { file } = busFileWithAStartedCard()
  const [reader] = databasesOpenedBy(() => busStartedTree(file, String(CARD)))
  expect(() => reader!.exec('SELECT 1')).toThrow('database is not open')

  const home = scratchDir()
  const linkedWorktree = scratchDir()
  writeFileSync(path.join(linkedWorktree, '.git'), 'gitdir: elsewhere')
  const machineBus = machineBusPath(home)
  mkdirSync(path.dirname(machineBus), { recursive: true })
  closedAfterTheTest(openBus(machineBus, { home, codeDir: linkedWorktree }))
  const [live, schemaOfTheCode] = databasesOpenedBy(() => openBus(machineBus, { home, codeDir: linkedWorktree }))
  closedAfterTheTest(live!)
  expect(() => schemaOfTheCode!.exec('SELECT 1')).toThrow('database is not open')
})

it('Me2dfb0002b2722051b14ce9feeda3ac656d29c207a78159b0eb8ecbe2abe6529', () => {
  const db = memoryBus()
  const ask = { need: 'merge', card: CARD, question: ownerMergeQuestion(CARD, null, 'May the card merge?') } as const
  const first = openOwnerWait(db, TS, OWNER, ask, [])
  expect(openOwnerWait(db, TS, OWNER, ask, [])).toBe(first)
  closeOwnerWait(db, TS, OWNER, first, 'yes', 1)
  expect(openOwnerWait(db, TS, OWNER, ask, [])).not.toBe(first)
})

it('M3ee22ea02a624a7dc102150613bcdbe5cba58e88fb95c02f54912638f1471385', () => {
  const db = memoryBus()
  appendEvent(db, eventOf(CARD_STARTED, { actor: null, legacy: true }))
  appendEvent(db, eventOf(CARD_DROPPED))
  expect(events(db, { notBy: OWNER, legacy: EITHER_JOURNAL }).map(({ type }) => type)).toEqual([CARD_STARTED])
})

it('M51e16523be51cb1994ba1bef18c8c7d63498db88cd082b0c8fd0ee85b3f69f23', () => {
  const db = memoryBus()
  appendEvent(db, eventOf(CARD_STARTED, { payload: { session: 's1' } }))
  appendEvent(db, eventOf(CARD_DROPPED, { payload: 'a payload that is no JSON' }))
  expect(lastPer(db, '$.session').map(({ type }) => type)).toEqual([CARD_STARTED])
})

it('M2ffe6fd16314185325f347bc5d718eccb5275bbbe16efe7112f88de8ac3aa8ab', () => {
  const db = memoryBus()
  appendEvent(db, eventOf(PR_OBSERVED, { pr: PR }))
  expect(latestPrInTheBus(db)).toBe(PR)
})

it('M308098bbb76e392ed74fdea3ded3e3afb6f25978f614765759c3baccdae18c48', () => {
  expect(alarmOfALeaseTheTaskRowDoesNotShow()).toMatchObject([{ card_id: CARD, pr: PR, head: HEAD }])
})

it('Ma6ff808666d2e63356972401edd7feddc8b168d6e543a2d95b4b1bbc266418ec', () => {
  const detail = expect.stringContaining(`the bus did not record ${keyOf(UPDATE_TASK)} as leased under lease_gen 1`)
  expect(alarmOfALeaseTheTaskRowDoesNotShow()).toMatchObject([{ data: { reason: LEASE_NOT_RECORDED, detail } }])
})

it('M547fc7fcdb11e9cf0aa36945103794a568555885a3455a92633ee6fd597107c8', () => {
  expect(mergeFailureBesideAQueuedUpdate({ reason: 'not_mergeable', behind: true })).toEqual({ failures: 0 })
  expect(mergeFailureBesideAQueuedUpdate({ reason: 'not_mergeable', behind: false })).toEqual({ failures: 1 })
})

it('M58d1a438f8a6bc84e10943ea225f37d270471a73004997fe98ab625c40ef1de6', () => {
  expect(mergeFailureBesideAQueuedUpdate({ reason: 'not_mergeable', behind: true })).toEqual({ failures: 0 })
  expect(mergeFailureBesideAQueuedUpdate({ reason: 'merge_failed', behind: true })).toEqual({ failures: 1 })
})

it('M96e9ff9cb9f973087e70721114921a9c8aa85e12afb0b48fbf689ab765f9dae9', () => {
  const db = memoryBus()
  appendEvent(db, eventOf(CARD_STARTED))
  const prepare = vi.spyOn(db, 'prepare')
  expect(matchingEvents(db, ['card.*'], 0, 1).map(({ type }) => type)).toEqual([CARD_STARTED])
  expect(prepare).toHaveBeenCalledOnce()
  expect(prepare.mock.calls[0]![0]).not.toContain('type IN')
})

it('Mb5c08f6a2e430c1687653e0cc6ef85bd8ef4e7704c2be029fd439ec176edf019', () => {
  expect(cursorAt(memoryBus(), 'a kind with no cursor')).toBeNull()
})
