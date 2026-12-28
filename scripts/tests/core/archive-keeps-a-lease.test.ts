import type { DatabaseSync } from 'node:sqlite'
import type { Lease, PullHead } from '../../core/lease.js'
import type { NodeStep } from '../../core/node.js'
import type { QueuedTask } from '../../core/queue.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { archiveClosedCards, CARD_ROW_KEYS, CARD_TABLES } from '../../core/archive.js'
import { BusRead } from '../../core/bus-read/index.js'
import { appendEvent, openBus } from '../../core/db.js'
import { BOARD_ALARM, TASK_LEASED } from '../../core/events/events.js'
import { taskKey } from '../../core/identifiers.js'
import { archivePathOf } from '../../core/layout/bus-path.js'
import { LEASE_NOT_RECORDED, leaseNext, leaseQueued, leaseWhileFree, releaseTask } from '../../core/lease.js'
import { Node } from '../../core/node.js'
import { queueTask } from '../../core/queue.js'
import { DIRTY_ROWS, PROJECTION_KEYS, reduce, SNAPSHOT } from '../../core/reducer.js'
import { nodeRepositoryOf } from '../../core/repositories/node-repository.js'
import { busProjections, cardTransitions, nodeSupply } from '../../supervisor/composition.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'

const TS = '2026-12-15T10:00:00.000Z'
const ARCHIVED_AT_MS = Date.parse('2026-12-17T10:00:00.000Z')
const HEAD = 'c'.repeat(40)
const TASK = { queue: 'merge' as const, cardId: 2866, pr: 2427, head: HEAD }
const KEY = taskKey(TASK)
const PULLS: PullHead[] = [{ pr: TASK.pr, state: 'open', head: HEAD }]
const ENDED_CARD = 2800
const ENDED_TASK = { queue: 'merge' as const, cardId: ENDED_CARD, pr: 2400, head: 'd'.repeat(40) }
const HOLDER = 'worker:merge:first'
const roots: string[] = []
const dbs: DatabaseSync[] = []

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const db of dbs.splice(0))
    db.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

interface Bench {
  db: DatabaseSync
  busPath: string
}

function bench(): Bench {
  const root = mkdtempSync(path.join(tmpdir(), 'archive-keeps-a-lease-'))
  roots.push(root)
  const busPath = path.join(root, 'bus.db')
  const db = openBus(busPath)
  dbs.push(db)
  return { db, busPath }
}

function reduced(db: DatabaseSync): void {
  reduce(db, 'pending', busProjections())
}

function archiveTheEndedCard({ db, busPath }: Bench): void {
  const ended = [{ card: ENDED_CARD, state: 'closed', prs: [], openPr: false, openWait: false }]
  expect(archiveClosedCards(db, archivePathOf(busPath), () => ended, ARCHIVED_AT_MS).cards).toBe(1)
}

function leaseAndRelease(db: DatabaseSync, task: QueuedTask & { pr: number, head: string }): void {
  const lease = leaseNext(db, [{ pr: task.pr, state: 'open', head: task.head }], TS, 'merge', HOLDER)
  expect(lease).toMatchObject({ taskKey: taskKey(task), leaseGen: 1 })
  releaseTask(db, cardTransitions(), TS, lease!, 'test')
}

function pathEvent(db: DatabaseSync, cardId: number): number {
  const dedupeKey = `path:${cardId}`
  appendEvent(db, { ts: TS, type: 'path', actor: 'policy', cardId, pr: null, head: null, dedupeKey, payload: {}, legacy: false })
  return (db.prepare('SELECT id FROM events WHERE dedupe_key = ?').get(dedupeKey) as { id: number }).id
}

function closedCardRow(db: DatabaseSync, eventId: number): void {
  db.prepare(`INSERT INTO cards (card_id, state, event_id) VALUES (?, 'closed', ?)`).run(ENDED_CARD, eventId)
}

function taskRow(db: DatabaseSync, key: string = KEY): unknown {
  return db.prepare('SELECT state, lease_gen FROM tasks WHERE task_key = ?').get(key)
}

function dirtyTasks(db: DatabaseSync): unknown[] {
  return db.prepare(`SELECT k1 FROM ${DIRTY_ROWS} WHERE tbl = 'tasks' ORDER BY k1`).all().map(row => (row as { k1: unknown }).k1)
}

function dirtyRows(db: DatabaseSync): unknown[] {
  return db.prepare(`SELECT tbl, k1 FROM ${DIRTY_ROWS} ORDER BY tbl, k1`).all()
}

function snapshotTasks(db: DatabaseSync): unknown[] {
  return db.prepare(`SELECT task_key FROM tasks_${SNAPSHOT} ORDER BY task_key`).all().map(row => (row as { task_key: unknown }).task_key)
}

function alarms(db: DatabaseSync): unknown[] {
  return new BusRead(db).slice(BOARD_ALARM, ['reason', 'task_key', 'lease_gen']).map(each => each.fields)
}

function taskBehindItsEvents(): DatabaseSync {
  const { db } = bench()
  queueTask(db, TS, TASK)
  leaseAndRelease(db, TASK)
  db.prepare('UPDATE tasks SET lease_gen = 0 WHERE task_key = ?').run(KEY)
  return db
}

class RecordingNode extends Node<NodeStep> {
  readonly started: string[] = []

  constructor(db: DatabaseSync) {
    super('merge', { silentMs: SILENT_MS, repository: nodeRepositoryOf(db), clock: () => new Date(TS), session: 'second', mode: 'live', env: {}, supply: { ...nodeSupply(), pullRequests: () => PULLS } })
  }

  protected candidates(): QueuedTask[] {
    return []
  }

  protected handle(lease: Lease): NodeStep {
    this.started.push(lease.taskKey)
    return { kind: 'fenced', taskKey: lease.taskKey }
  }
}

async function oneTurn(node: RecordingNode): Promise<void> {
  const controller = new AbortController()
  await node.run({ signal: controller.signal, pause: async () => controller.abort() })
}

describe('archiving a card never loses the lease of another', () => {
  it('a task released before another card is archived is leased again after it', () => {
    const live = bench()
    const { db } = live
    queueTask(db, TS, TASK)
    reduced(db)
    leaseAndRelease(db, TASK)

    pathEvent(db, ENDED_CARD)
    archiveTheEndedCard(live)
    reduced(db)

    const second = leaseNext(db, PULLS, TS, 'merge', HOLDER)
    expect(second).toMatchObject({ taskKey: KEY, leaseGen: 2 })
    reduced(db)
    expect(taskRow(db)).toEqual({ state: 'leased', lease_gen: 2 })
    releaseTask(db, cardTransitions(), TS, second!, 'test')
    reduced(db)
    expect(leaseNext(db, PULLS, TS, 'merge', HOLDER)).toMatchObject({ taskKey: KEY, leaseGen: 3 })
    expect(alarms(db)).toEqual([])
  })

  it('the archive clears the dirty marks and snapshot rows of the cards it moved and keeps the marks of every other card', () => {
    const live = bench()
    const { db } = live
    queueTask(db, TS, TASK)
    queueTask(db, TS, ENDED_TASK)
    reduced(db)
    leaseAndRelease(db, TASK)
    db.prepare(`UPDATE tasks SET state = 'completed' WHERE card_id = ?`).run(ENDED_CARD)
    expect(dirtyTasks(db)).toEqual([taskKey(ENDED_TASK), KEY].sort())

    archiveTheEndedCard(live)
    expect(dirtyTasks(db)).toEqual([KEY])
    expect(snapshotTasks(db)).toEqual([KEY])
    expect(taskRow(db, taskKey(ENDED_TASK))).toBeUndefined()
  })

  it('a row of the moved card that only the snapshot still holds is not brought back', () => {
    const live = bench()
    const { db } = live
    queueTask(db, TS, ENDED_TASK)
    reduced(db)
    db.prepare('DELETE FROM tasks WHERE card_id = ?').run(ENDED_CARD)
    expect(dirtyTasks(db)).toEqual([taskKey(ENDED_TASK)])

    archiveTheEndedCard(live)
    expect(dirtyTasks(db)).toEqual([])
    expect(snapshotTasks(db)).toEqual([])
  })

  it('a row that passed from the moved card to another since the last reduce keeps its mark and its snapshot', () => {
    const live = bench()
    const { db } = live
    queueTask(db, TS, ENDED_TASK)
    reduced(db)
    db.prepare('UPDATE tasks SET card_id = ? WHERE card_id = ?').run(TASK.cardId, ENDED_CARD)

    archiveTheEndedCard(live)
    expect(dirtyTasks(db)).toEqual([taskKey(ENDED_TASK)])
    expect(snapshotTasks(db)).toEqual([taskKey(ENDED_TASK)])
    expect(taskRow(db, taskKey(ENDED_TASK))).toEqual({ state: 'queued', lease_gen: 0 })
  })

  it('a dirty row of another table whose key equals the number of the moved card keeps its mark', () => {
    const live = bench()
    const { db } = live
    const endedEvent = pathEvent(db, ENDED_CARD)
    const otherEvent = pathEvent(db, TASK.cardId)
    reduced(db)
    closedCardRow(db, endedEvent)
    db.prepare(`INSERT INTO prs (pr, card_id, state, event_id) VALUES (?, ?, 'open', ?)`).run(ENDED_CARD, TASK.cardId, otherEvent)
    expect(dirtyRows(db)).toEqual([{ tbl: 'cards', k1: ENDED_CARD }, { tbl: 'prs', k1: ENDED_CARD }])

    archiveTheEndedCard(live)
    expect(dirtyRows(db)).toEqual([{ tbl: 'prs', k1: ENDED_CARD }])
  })

  it('a bus that keeps no dirty marks archives a card', () => {
    const live = bench()
    const { db } = live
    closedCardRow(db, pathEvent(db, ENDED_CARD))
    expect(db.prepare('SELECT name FROM sqlite_master WHERE name = ?').get(DIRTY_ROWS)).toBeUndefined()

    archiveTheEndedCard(live)
    expect(db.prepare('SELECT card_id FROM cards').all()).toEqual([])
  })

  it('the archive names the rows of each card table by the key the reducer marks them with', () => {
    expect(CARD_ROW_KEYS).toEqual(Object.fromEntries(CARD_TABLES.map(table => [table, PROJECTION_KEYS[table]])))
  })
})

describe('a lease the bus did not record', () => {
  it('a lease the bus did not record is not given and raises one alarm', async () => {
    const db = taskBehindItsEvents()
    expect(leaseNext(db, PULLS, TS, 'merge', HOLDER)).toBeNull()
    expect(leaseQueued(db, TS, KEY, HOLDER)).toBeNull()
    expect(leaseWhileFree(db, TS, TASK, HOLDER, 1)).toBeNull()

    const node = new RecordingNode(db)
    await oneTurn(node)
    expect(node.started).toEqual([])
    expect(new BusRead(db).slice(TASK_LEASED, ['lease_gen']).map(each => each.fields.lease_gen)).toEqual([1])
    expect(alarms(db)).toEqual([{ reason: LEASE_NOT_RECORDED, task_key: KEY, lease_gen: 1 }])
  })

  it('a healthy task queued behind a refused one is leased by the same call', () => {
    const db = taskBehindItsEvents()
    const healthy = { queue: 'merge' as const, cardId: 2867, pr: 2430, head: 'e'.repeat(40) }
    queueTask(db, TS, healthy)
    const pulls: PullHead[] = [...PULLS, { pr: healthy.pr, state: 'open', head: healthy.head }]

    expect(leaseNext(db, pulls, TS, 'merge', HOLDER)).toMatchObject({ taskKey: taskKey(healthy), leaseGen: 1 })
    expect(leaseNext(db, pulls, TS, 'merge', HOLDER)).toBeNull()
    expect(alarms(db)).toEqual([{ reason: LEASE_NOT_RECORDED, task_key: KEY, lease_gen: 1 }])
  })

  it('a task refused again at a later lease_gen raises a second alarm', () => {
    const db = taskBehindItsEvents()
    const fallBehindTo = db.prepare('UPDATE tasks SET lease_gen = ? WHERE task_key = ?')
    expect(leaseNext(db, PULLS, TS, 'merge', HOLDER)).toBeNull()

    fallBehindTo.run(1, KEY)
    const second = leaseNext(db, PULLS, TS, 'merge', HOLDER)
    expect(second).toMatchObject({ taskKey: KEY, leaseGen: 2 })
    releaseTask(db, cardTransitions(), TS, second!, 'test')
    fallBehindTo.run(1, KEY)
    expect(leaseNext(db, PULLS, TS, 'merge', HOLDER)).toBeNull()
    expect(alarms(db)).toEqual([1, 2].map(lease_gen => ({ reason: LEASE_NOT_RECORDED, task_key: KEY, lease_gen })))
  })

  it.each([
    { half: 'the new lease_gen without the leased state', left: `state = 'queued'`, row: { state: 'queued', lease_gen: 1 } },
    { half: 'the leased state without the new lease_gen', left: 'lease_gen = 0', row: { state: 'leased', lease_gen: 0 } },
  ])('a row that holds $half gives no lease and raises the alarm', ({ left, row }) => {
    const { db } = bench()
    queueTask(db, TS, TASK)
    reduced(db)
    db.exec(`CREATE TEMP TRIGGER half_recorded AFTER UPDATE ON main.tasks WHEN NEW.state = 'leased' AND NEW.lease_gen = 1 BEGIN UPDATE tasks SET ${left} WHERE task_key = NEW.task_key; END`)

    expect(leaseNext(db, PULLS, TS, 'merge', HOLDER)).toBeNull()
    expect(taskRow(db)).toEqual(row)
    expect(alarms(db)).toEqual([{ reason: LEASE_NOT_RECORDED, task_key: KEY, lease_gen: 1 }])
  })

  it('a node starts a session on a lease the bus did record', async () => {
    const { db } = bench()
    queueTask(db, TS, TASK)
    const node = new RecordingNode(db)
    await oneTurn(node)
    expect(node.started).toContain(KEY)
    expect(alarms(db)).toEqual([])
  })
})
