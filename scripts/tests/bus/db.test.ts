import type { DatabaseSync } from 'node:sqlite'
import type { BusEvent } from '../../core/db.js'
import type { Node, NodeStep } from '../../core/node.js'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { Worker } from 'node:worker_threads'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BUS_VERSION_RECORD } from '../../core/bus-version.js'
import { appendEvent, BUSY_TIMEOUT_MS, CACHE_KIB, inTransaction, openBus, OWNER_WAITS } from '../../core/db.js'
import { CARD_WAITING, MUTATION_SURVIVED, MUTATION_UNCHECKED, WITNESS_DOWNGRADE } from '../../core/events/events.js'
import { isActor, taskKey } from '../../core/identifiers.js'
import { FACTORY_FOLDERS } from '../../core/layout/factory-paths.js'
import { DIRTY_ROWS, projectionDump, reduce, SNAPSHOT } from '../../core/reducer.js'
import { TICK_MS } from '../../core/session/cadence.js'
import { DISK_FLOOR_BYTES } from '../../ports/disk.js'
import { cardIdOf } from '../../ports/identifier-shapes.js'
import { busProjections, nodeSupply } from '../../supervisor/composition.js'
import { startBus } from '../../supervisor/run.js'
import { CloseNode, LaunchNode, MergeNode, ReviewNode, UpdateNode, WitnessNode } from '../nodes/nodes-over-their-bus.js'
import { openOwnerWaitInWords as openOwnerWait } from './worded-wait.js'

const HEAD = '0123456789abcdef0123456789abcdef01234567'
const WAIT_ON_MAIN_MS = 5000
const LOCK_HELD_MS = WAIT_ON_MAIN_MS + 1000
const HOLDS_THE_WRITE_LOCK = `
const { DatabaseSync } = require('node:sqlite')
const { workerData } = require('node:worker_threads')
const db = new DatabaseSync(workerData.file)
db.exec('BEGIN IMMEDIATE')
Atomics.store(workerData.signal, 0, 1)
Atomics.notify(workerData.signal, 0)
Atomics.wait(workerData.signal, 1, 0, workerData.holdMs)
db.exec('COMMIT')
db.close()
`
const roots: string[] = []
const REPO_ROOT = path.join(import.meta.dirname, '..', '..', '..')
const SQLITE_LOADER = 'scripts/core/sqlite.ts'
const PRODUCT_OPENER = 'scripts/core/ports/read-only-bus.ts'
const OPENED_BEFORE_THE_CONTOURS = ['scripts/window/eddies-measure.ts', 'scripts/window/watch-cursor-repository.ts']

afterEach(() => {
  vi.restoreAllMocks()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function newBus(): ReturnType<typeof openBus> {
  const root = mkdtempSync(path.join(tmpdir(), 'bus-db-'))
  roots.push(root)
  return openBus(path.join(root, 'bus.db'))
}

function observed(overrides: Partial<BusEvent> = {}): BusEvent {
  return {
    ts: '2026-10-09T12:00:00.000Z',
    type: 'pr.observed',
    actor: 'netwatch',
    cardId: 792,
    pr: 800,
    head: HEAD,
    dedupeKey: 'pr:800:abc',
    payload: { base: 'main', head: HEAD, mergeable: 'clean', ci: 'green', auto_merge: false, draft: false },
    legacy: false,
    ...overrides,
  }
}

function plansOf(db: DatabaseSync, sql: string): string[] {
  return db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all().map(row => String(row.detail))
}

function scansEvents(db: DatabaseSync, sql: string): boolean {
  const names = new Set(['events', ...[...sql.matchAll(/\bevents AS (\w+)/g)].map(found => found[1])])
  return plansOf(db, sql).some(detail => /^SCAN (\w+)/.exec(detail) !== null && names.has(/^SCAN (\w+)/.exec(detail)![1]))
}

type QuietNode = (db: DatabaseSync, clock: () => Date) => { node: Node<NodeStep>, prototype: object }

function shadowParts(db: DatabaseSync, clock: () => Date): never {
  return { db, clock, session: 'idle', mode: 'shadow', env: {}, processes: { commandLine: () => null, signalGroup: () => {} }, disk: () => ({ bavail: 1, bsize: DISK_FLOOR_BYTES }), isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }), lanes: () => 2 } as never
}

const QUIET_NODES: Record<string, QuietNode> = {
  launch: (db, clock) => ({ node: new LaunchNode({ ...shadowParts(db, clock) as object, mode: 'live' } as never), prototype: LaunchNode.prototype }),
  review: (db, clock) => ({ node: new ReviewNode(shadowParts(db, clock)), prototype: ReviewNode.prototype }),
  merge: (db, clock) => ({ node: new MergeNode(shadowParts(db, clock)), prototype: MergeNode.prototype }),
  update: (db, clock) => ({ node: new UpdateNode(shadowParts(db, clock)), prototype: UpdateNode.prototype }),
  close: (db, clock) => ({ node: new CloseNode(shadowParts(db, clock)), prototype: CloseNode.prototype }),
  witness: (db, clock) => ({ node: new WitnessNode(shadowParts(db, clock)), prototype: WitnessNode.prototype }),
}

describe('bus.db', () => {
  it('opens in WAL mode with the five tables of the contract and the mains and chains the restart queue reads, the node cursors, the plan journal, the owner waits and the mutation records', () => {
    const db = newBus()
    expect(db.prepare('PRAGMA journal_mode').get()).toEqual({ journal_mode: 'wal' })
    const tables = db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`).all().map(row => row.name)
    expect(tables).toEqual(['card_bodies', 'card_releases', 'cards', 'chains', 'decisions', 'events', 'heartbeats', 'mains', 'mutation_records', 'node_cursors', 'owner_waits', 'plan_items', 'plans', 'projection_watermarks', 'prs', 'roles', 'tasks'])
    const taskColumns = db.prepare('PRAGMA table_info(tasks)').all().map(row => row.name)
    expect(taskColumns).toContain('lease_gen')
    db.close()
  })

  it('bus start closes the owner waits of merged, closed and dropped cards', () => {
    const db = newBus()
    const ts = '2026-10-09T12:00:00.000Z'
    let sequence = 0
    const append = (type: string, fields: Partial<BusEvent>): void => {
      sequence += 1
      appendEvent(db, { ts, type, actor: 'owner', cardId: null, pr: null, head: null, dedupeKey: `${type}:${sequence}`, payload: {}, legacy: false, ...fields })
    }
    const downgrade = (cardId: number): void => append(CARD_WAITING, { actor: 'worker:intake:s1', cardId, payload: { reason: WITNESS_DOWNGRADE, witnesses: ['w'], actions: [`разрешить понижение свидетеля w у #${cardId}`] } })
    for (const cardId of [1262, 1292, 1293, 1300]) {
      append('card.admitted', { actor: 'reducer', cardId, payload: { lane: 'lane-1', decision: 'auto', contour: 'cheap', depends: [] } })
      downgrade(cardId)
    }
    const question = openOwnerWait(db, ts, 'policy', { need: 'decision', text: 'which path?', card: 1292, request: 7 })
    for (const [cardId, pr] of [[1292, 900], [1293, 901]] as const) {
      append('card.started', { actor: 'worker:launch:s1', cardId, payload: { session: 's1' } })
      append('pr.opened', { actor: 'worker:launch:s1', cardId, payload: { pr } })
    }
    for (const [cardId, pr] of [[1292, 900], [1293, 901]] as const)
      append('merge.done', { actor: 'worker:merge:s1', cardId, pr, head: HEAD, payload: { commit: HEAD, rule: 'auto' } })
    append('card.closed', { cardId: 1293, pr: 901 })
    append('card.dropped', { cardId: 1262, payload: { replaced_by: 1263 } })
    reduce(db, 'pending', busProjections())
    for (const table of [OWNER_WAITS, `${OWNER_WAITS}_${SNAPSHOT}`])
      db.exec(`UPDATE ${table} SET state = 'open', answer = NULL`)
    db.exec(`DELETE FROM ${DIRTY_ROWS}`)
    const openWaits = (): unknown[] => db.prepare(`SELECT card_id, id FROM ${OWNER_WAITS} WHERE state = 'open' ORDER BY card_id, id`).all().map(row => [row.card_id, row.id])
    expect(openWaits()).toHaveLength(5)
    const closed = startBus(db, () => new Date(ts))
    expect(closed).toHaveLength(4)
    expect(closed).toContain(question)
    expect(reduce(db, 'pending', busProjections()).rejected).toBe(0)
    expect(openWaits()).toEqual([[1300, expect.stringMatching(/^W\d+$/)]])
    expect(db.prepare(`SELECT answer FROM ${OWNER_WAITS} WHERE state = 'closed' ORDER BY card_id`).all().map(row => row.answer)).toEqual(['card #1262 dropped', 'card #1292 merged', 'card #1292 merged', 'card #1293 closed'])
    expect(startBus(db, () => new Date(ts))).toEqual([])
    db.close()
  })

  it('a bus without the mutation records gets the table and keeps its other projections at the next reduce', () => {
    const file = newBus()
    const at = file.prepare('PRAGMA database_list').get()!.file as string
    const wait = openOwnerWait(file, '2026-10-09T12:00:00.000Z', 'policy', { need: 'decision', text: 'which path?', card: 792, request: 7 })
    appendEvent(file, observed())
    reduce(file, 'pending', busProjections())
    const others = (dump: string): unknown => ({ ...JSON.parse(dump) as object, mutation_records: null })
    const before = projectionDump(file)
    for (const write of ['insert', 'update', 'delete'])
      file.exec(`DROP TRIGGER ${DIRTY_ROWS}_mutation_records_${write}`)
    file.exec(`DROP TABLE mutation_records_${SNAPSHOT}; DROP TABLE mutation_records;`)
    file.close()

    const db = openBus(at)
    const survivor = { contract: 1, file: 'src/a.ts', line: 3, operator: 'code:===', source: '===', replacement: '!==', release: null, module: null }
    appendEvent(db, observed({ type: MUTATION_SURVIVED, actor: 'policy', dedupeKey: 'mutation:1', payload: survivor }))
    expect(reduce(db, 'pending', busProjections()).rejected).toBe(0)
    expect(others(projectionDump(db))).toEqual(others(before))
    expect(before).toContain(wait)
    expect(db.prepare('SELECT file, card_id, pr, state FROM mutation_records').all().map(row => ({ ...row }))).toEqual([{ file: 'src/a.ts', card_id: 792, pr: 800, state: 'open' }])
    db.close()
  })

  it('a bus of the version before the unchecked mutations gets the two columns and keeps its records', () => {
    const file = newBus()
    const at = file.prepare('PRAGMA database_list').get()!.file as string
    const survivor = { contract: 1, file: 'src/a.ts', line: 3, operator: 'code:===', source: '===', replacement: '!==', release: null, module: null }
    appendEvent(file, observed({ type: MUTATION_SURVIVED, actor: 'policy', dedupeKey: 'mutation:1', payload: survivor }))
    reduce(file, 'pending', busProjections())
    const columnsOf = (db: ReturnType<typeof newBus>): unknown[] => db.prepare(`SELECT name FROM pragma_table_info('mutation_records')`).all().map(row => row.name)
    const recordsOf = (db: ReturnType<typeof newBus>): unknown[] => db.prepare('SELECT file, state, reason, run FROM mutation_records ORDER BY file').all().map(row => ({ ...row }))
    for (const table of ['mutation_records', `mutation_records_${SNAPSHOT}`]) {
      for (const column of ['reason', 'run'])
        file.exec(`ALTER TABLE ${table} DROP COLUMN ${column}`)
    }
    file.exec(`${BUS_VERSION_RECORD} = 13`)
    expect(columnsOf(file)).not.toContain('reason')
    file.close()

    const db = openBus(at)
    expect(columnsOf(db).slice(-2)).toEqual(['reason', 'run'])
    expect(recordsOf(db)).toEqual([{ file: 'src/a.ts', state: 'open', reason: null, run: null }])
    appendEvent(db, observed({ type: MUTATION_UNCHECKED, actor: 'policy', dedupeKey: 'mutation:2', payload: { ...survivor, contract: 2, file: 'src/b.ts', reason: 'no test loads its file', run: 42 } }))
    expect(reduce(db, 'pending', busProjections()).rejected).toBe(0)
    const both = [{ file: 'src/a.ts', state: 'open', reason: null, run: null }, { file: 'src/b.ts', state: 'unchecked', reason: 'no test loads its file', run: 42 }]
    expect(recordsOf(db)).toEqual(both)
    expect(reduce(db, 'rebuild', busProjections()).rejected).toBe(0)
    expect(recordsOf(db)).toEqual(both)
    db.close()
  })

  describe('opened by the code of a checkout', () => {
    const MISSING_COLUMN = 'run'

    function machine(): { home: string, live: string, outside: string, main: string, linked: string, installed: string } {
      const root = mkdtempSync(path.join(tmpdir(), 'bus-schema-'))
      roots.push(root)
      const home = path.join(root, 'home')
      const main = path.join(root, 'main', 'code', 'core')
      const linked = path.join(root, 'linked', 'code', 'core')
      const installed = path.join(root, 'linked', 'node_modules', 'mikoshi-construct', 'dist')
      for (const dir of [main, linked, installed, path.join(root, 'main', '.git')])
        mkdirSync(dir, { recursive: true })
      writeFileSync(path.join(root, 'linked', '.git'), `gitdir: ${path.join(root, 'main', '.git', 'worktrees', 'linked')}\n`)
      return { home, live: path.join(home, '.construct', 'bus.db'), outside: path.join(root, 'copy', 'bus.db'), main, linked, installed }
    }

    function behindTheCode(file: string, home: string, codeDir: string): void {
      const db = openBus(file, { home, codeDir })
      db.exec(`ALTER TABLE mutation_records DROP COLUMN ${MISSING_COLUMN}; DROP TABLE card_releases; DROP INDEX events_by_card;`)
      db.close()
    }

    function schemaOf(db: DatabaseSync): unknown[] {
      return db.prepare('SELECT type, name, sql FROM sqlite_master ORDER BY type, name').all().map(row => ({ ...row }))
    }

    function has(db: DatabaseSync): { column: boolean, table: boolean, index: boolean } {
      const names = db.prepare('SELECT name FROM sqlite_master').all().map(row => row.name)
      const columns = db.prepare(`SELECT name FROM pragma_table_info('mutation_records')`).all().map(row => row.name)
      return { column: columns.includes(MISSING_COLUMN), table: names.includes('card_releases'), index: names.includes('events_by_card') }
    }

    const UPGRADED = { column: true, table: true, index: true }
    const LEFT_AS_IT_WAS = { column: false, table: false, index: false }

    it('code in a linked worktree opens a live bus and adds no table and no column to it', () => {
      const { home, live, main, linked } = machine()
      const ownBus = path.join(home, '.construct', 'owner--repo', 'bus.db')
      const stderr = vi.spyOn(console, 'error').mockImplementation(() => {})
      for (const file of [live, ownBus]) {
        behindTheCode(file, home, main)
        const db = openBus(file, { home, codeDir: linked })
        expect(has(db)).toEqual(LEFT_AS_IT_WAS)
        expect(db.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 })
        expect(db.prepare('PRAGMA cache_size').get()).toEqual({ cache_size: -CACHE_KIB })
        expect(appendEvent(db, observed())).toBe(true)
        db.close()
      }
      expect(stderr).toHaveBeenCalledTimes(2)
    })

    it('code in the main checkout adds the missing column to a live bus that a linked worktree left as it was, and the worktree names that column', () => {
      const { home, live, main, linked } = machine()
      behindTheCode(live, home, main)
      const stderr = vi.spyOn(console, 'error').mockImplementation(() => {})
      openBus(live, { home, codeDir: linked }).close()
      expect(stderr.mock.calls).toEqual([[`the live bus ${live} is opened as it is by the code of a linked worktree; missing: table card_releases, column mutation_records.${MISSING_COLUMN}; the bus of main adds them once the card has merged`]])

      const db = openBus(live, { home, codeDir: main })
      expect(has(db)).toEqual(UPGRADED)
      expect(stderr).toHaveBeenCalledTimes(1)
      db.close()
    })

    it('a bus outside the live buses, and a live bus that does not exist yet, get the schema from a linked worktree', () => {
      const { home, live, outside, linked } = machine()
      const stderr = vi.spyOn(console, 'error').mockImplementation(() => {})
      behindTheCode(outside, home, linked)
      for (const file of [outside, live]) {
        const db = openBus(file, { home, codeDir: linked })
        expect(has(db)).toEqual(UPGRADED)
        db.close()
      }
      expect(stderr).not.toHaveBeenCalled()
    })

    it('an installed build under node_modules of a linked worktree still upgrades its live bus', () => {
      const { home, live, main, installed } = machine()
      behindTheCode(live, home, main)
      const stderr = vi.spyOn(console, 'error').mockImplementation(() => {})
      const db = openBus(live, { home, codeDir: installed })
      expect(has(db)).toEqual(UPGRADED)
      expect(stderr).not.toHaveBeenCalled()
      db.close()
    })

    it('a complete live bus opened from a linked worktree prints nothing and keeps its schema', () => {
      const { home, live, main, linked } = machine()
      const born = openBus(live, { home, codeDir: main })
      const before = schemaOf(born)
      born.close()
      const stderr = vi.spyOn(console, 'error').mockImplementation(() => {})
      const db = openBus(live, { home, codeDir: linked })
      expect(schemaOf(db)).toEqual(before)
      expect(stderr).not.toHaveBeenCalled()
      db.close()
    })
  })

  it('a second event with the same dedupe_key is not inserted', () => {
    const db = newBus()
    expect(appendEvent(db, observed())).toBe(true)
    expect(appendEvent(db, observed({ ts: '2026-10-09T12:01:00.000Z' }))).toBe(false)
    expect(appendEvent(db, observed({ dedupeKey: 'pr:800:def' }))).toBe(true)
    expect(db.prepare('SELECT count(*) AS n FROM events').get()).toEqual({ n: 2 })
    db.close()
  })

  it('keeps events append-only: an update or a delete is refused', () => {
    const db = newBus()
    appendEvent(db, observed())
    expect(() => db.exec(`UPDATE events SET type = 'x'`)).toThrow(/append-only/)
    expect(() => db.exec('DELETE FROM events')).toThrow(/append-only/)
    db.close()
  })

  it('refuses an event outside the actor enum, a partial head or a non-integer pr', () => {
    const db = newBus()
    expect(() => appendEvent(db, observed({ actor: 'window' }))).toThrow(/actor/)
    expect(() => appendEvent(db, observed({ head: 'abc123' }))).toThrow(/full sha/)
    expect(() => appendEvent(db, observed({ pr: 1.5 }))).toThrow(/pr/)
    expect(db.prepare('SELECT count(*) AS n FROM events').get()).toEqual({ n: 0 })
    db.close()
  })

  it('a null actor is stored only on a legacy event', () => {
    const db = newBus()
    const insert = db.prepare(`INSERT INTO events (ts, type, actor, dedupe_key, payload, legacy) VALUES ('2026-10-09T12:00:00.000Z', 'note', NULL, ?, '{}', ?)`)
    expect(() => insert.run('live:1', 0)).toThrow(/CHECK/)
    insert.run('legacy:1', 1)
    expect(db.prepare('SELECT count(*) AS n FROM events').get()).toEqual({ n: 1 })
    db.close()
  })

  it('enforces task_key UNIQUE in tasks', () => {
    const db = newBus()
    appendEvent(db, observed())
    const insert = db.prepare(`INSERT INTO tasks (task_key, queue, card_id, state, event_id) VALUES (?, 'review', 792, 'queued', 1)`)
    insert.run('review:792:800:-')
    expect(() => insert.run('review:792:800:-')).toThrow(/UNIQUE/)
    db.close()
  })

  it('with two connections, one holding BEGIN IMMEDIATE, the second waits in inTransaction instead of throwing database is locked', async () => {
    const db = newBus()
    const file = db.prepare('PRAGMA database_list').get()!.file as string
    const signal = new Int32Array(new SharedArrayBuffer(8))
    const holder = new Worker(HOLDS_THE_WRITE_LOCK, { eval: true, workerData: { file, signal, holdMs: LOCK_HELD_MS } })
    const holderDone = once(holder, 'exit')
    expect(Atomics.wait(signal, 0, 0, 10_000)).not.toBe('timed-out')

    const started = performance.now()
    expect(inTransaction(db, () => appendEvent(db, observed()))).toBe(true)
    expect(performance.now() - started).toBeGreaterThan(WAIT_ON_MAIN_MS)
    expect(BUSY_TIMEOUT_MS).toBeGreaterThan(LOCK_HELD_MS)
    expect(db.prepare('SELECT count(*) AS n FROM events').get()).toEqual({ n: 1 })
    await holderDone
    db.close()
  }, LOCK_HELD_MS * 3)

  it('the last event of a type and the events of a card are read through an index', () => {
    const db = newBus()
    const lastOfType = plansOf(db, `SELECT id FROM events WHERE type = ? ORDER BY id DESC LIMIT 1`)
    const ofCard = plansOf(db, `SELECT id FROM events WHERE card_id = ? AND id > ? LIMIT 1`)
    expect(lastOfType).toEqual([expect.stringMatching(/^SEARCH events USING (COVERING )?INDEX events_by_type \(type=\?\)$/)])
    expect(ofCard).toEqual([expect.stringMatching(/^SEARCH events USING (COVERING )?INDEX events_by_card \(card_id=\? AND id>\?\)$/)])
    expect(db.prepare('PRAGMA cache_size').get()).toEqual({ cache_size: -CACHE_KIB })
    db.close()
  })

  it.each(Object.keys(QUIET_NODES))('a tick with no new events runs no query that scans events, and the %s node still computes its candidates on it', async (kind) => {
    const db = newBus()
    let now = Date.parse('2026-10-09T12:00:00.000Z')
    const clock = (): Date => new Date(now)
    for (let index = 0; index < 50; index++)
      appendEvent(db, observed({ cardId: 700 + index, pr: 700 + index, dedupeKey: `pr:${700 + index}:abc` }))
    const { node, prototype } = QUIET_NODES[kind]!(db, clock)
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(prototype as unknown as { before: () => void }, 'before').mockImplementation(() => {})
    const candidates = vi.spyOn(prototype as unknown as { candidates: () => unknown }, 'candidates')
    const controller = new AbortController()
    const queries = new Set<string>()
    const prepare = db.prepare.bind(db)
    let pauses = 0
    let candidatesBefore = 0
    const pause = async (): Promise<void> => {
      if (node instanceof LaunchNode)
        node.stopOverdue()
      pauses += 1
      if (pauses === 1) {
        now += TICK_MS
        candidatesBefore = candidates.mock.calls.length
        db.prepare = (sql: string) => {
          queries.add(sql)
          return prepare(sql)
        }
        return
      }
      db.prepare = prepare
      controller.abort()
    }
    await node.run({ pause, signal: controller.signal, supply: nodeSupply() })
    expect(candidatesBefore).toBeGreaterThan(0)
    expect(candidates.mock.calls.length).toBeGreaterThan(candidatesBefore)
    expect([...queries].filter(sql => scansEvents(db, sql))).toEqual([])
    db.close()
  })

  it('every bus database open under the factory contours passes the busy timeout, and the product opener alone goes past the loader, for reading', () => {
    const lines = FACTORY_FOLDERS.sharedCode
      .flatMap(folder => readdirSync(path.join(REPO_ROOT, folder), { recursive: true, encoding: 'utf8' }).map(file => path.posix.join(folder, file)))
      .filter(file => file.endsWith('.ts') && !OPENED_BEFORE_THE_CONTOURS.includes(file))
      .flatMap(file => readFileSync(path.join(REPO_ROOT, file), 'utf8').split('\n').map(line => ({ file, line })))
    const opens = lines.filter(({ line }) => line.includes('openDatabase(') && !line.includes('function openDatabase('))
    expect(opens.length).toBeGreaterThan(0)
    expect(opens.filter(({ line }) => !line.includes('timeout: BUSY_TIMEOUT_MS'))).toEqual([])
    const pastTheLoader = lines.filter(({ file, line }) => line.includes('DatabaseSync(') && file !== SQLITE_LOADER)
    expect(pastTheLoader.map(({ file }) => file)).toEqual([PRODUCT_OPENER])
    expect(pastTheLoader.filter(({ line }) => !line.includes('{ readOnly: true }'))).toEqual([])
  })
})

describe('identifiers', () => {
  it('task_key is <queue>:<card_id>:<pr|->:<head|->', () => {
    expect(taskKey({ queue: 'review', cardId: 792, pr: 800, head: HEAD })).toBe(`review:792:800:${HEAD}`)
    expect(taskKey({ queue: 'launch', cardId: 792 })).toBe('launch:792:-:-')
    expect(taskKey({ queue: 'update', cardId: 792, pr: 800 })).toBe('update:792:800:-')
    expect(() => taskKey({ queue: 'review', cardId: 792, pr: 800, head: 'abc123' })).toThrow(/full sha/)
    expect(() => taskKey({ queue: 'review', cardId: 0 })).toThrow(/card_id/)
  })

  it('reads a card id from a number, a numeric string, a card line or an object, and nothing from a bare slug', () => {
    expect(cardIdOf(656)).toBe(656)
    expect(cardIdOf('656')).toBe(656)
    expect(cardIdOf('#753 owner-merges-narrows [implement/runner/S/cheap/owner] · depends — · blocks —')).toBe(753)
    expect(cardIdOf({ id: 729, name: 'x' })).toBe(729)
    expect(cardIdOf('271-2')).toBe(271)
    expect(cardIdOf('shredder-collect')).toBeNull()
    expect(cardIdOf(null)).toBeNull()
  })

  it('accepts the actor enum and nothing else', () => {
    for (const actor of ['netwatch', 'reducer', 'owner', 'policy', 'worker:review:827aa1a1'])
      expect(isActor(actor)).toBe(true)
    for (const actor of ['window', 'worker:review', 'worker::s', ''])
      expect(isActor(actor)).toBe(false)
  })
})
