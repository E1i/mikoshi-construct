import type { BusEvent } from '../../ports/bus-shapes.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { REJECTED } from '../../core/events.js'
import { Rejection } from '../../core/stored-event.js'
import { runDecisionsAdd } from '../../policy/decisions/add.js'
import { recordDecision } from '../../policy/decisions/index.js'
import { BusFakeStore, decisionEventReadsOnFakeStore } from './bus-fake.js'
import { projectionsOnTheFake } from './merge-bench.js'

const DECISION_EVENT_READS = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)

const FILE = '/d/owner-decisions.md'
const ARCHIVE = '/d/owner-decisions.archive.md'
const NOW = new Date('2026-10-10T08:30:00Z')
const TS = '2026-10-10T08:00:00.000Z'
const BEFORE = '# Owner decisions\n\n- D-1 · 2026-10-08 — one.\n'
const HISTORICAL_IMPORT = [
  { decision_id: 2, text: '#807 stays owner-merged.', scope: [807] },
  { decision_id: 77, text: 'Owner-PR мержится шиной по pass ревью воркера и зелёному CI.', scope: [] },
]
const roots: string[] = []
let sequence = 0

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function newBus(): BusFakeStore {
  const root = mkdtempSync(path.join(tmpdir(), 'bus-decisions-'))
  roots.push(root)
  return new BusFakeStore(new DatabaseSync(path.join(root, 'bus.db')), Rejection)
}

function event(type: string, fields: Partial<BusEvent>): BusEvent {
  sequence += 1
  return { ts: TS, type, actor: 'owner', cardId: null, pr: null, head: null, dedupeKey: `${type}:test-${sequence}`, payload: {}, legacy: false, ...fields }
}

function stopped(cardId: number, reason: string): BusEvent {
  return event('card.stopped', { actor: 'worker:answer:s1', cardId, payload: { reason, detail: `card ${cardId} stopped on ${reason}` } })
}

function recorded(decisionId: number, scope: number[], actor = 'owner'): BusEvent {
  return event('decision.recorded', { actor, payload: { decision_id: decisionId, text: `decision ${decisionId}`, scope, source: 'owner' } })
}

function add({ db }: BusFakeStore, files: Record<string, string>, args: string[]): { code: number, err: string[], files: Record<string, string> } {
  const state = { ...files }
  const err: string[] = []
  const code = runDecisionsAdd(['--file', FILE, ...args], {
    decisions: '/home/x/.construct/owner-decisions.md',
    now: () => NOW,
    exists: file => file in state,
    read: file => state[file]!,
    write: (file, text) => {
      state[file] = text
    },
    remove: (file) => {
      delete state[file]
    },
    lock: () => () => {},
    record: decision => recordDecision(db, decision, DECISION_EVENT_READS),
    settled: () => false,
    out: () => {},
    err: line => err.push(line),
  })
  return { code, err, files: state }
}

function rows({ db }: BusFakeStore, query: string): Record<string, unknown>[] {
  return db.prepare(query).all() as Record<string, unknown>[]
}

describe('owner decisions on the bus', () => {
  it('decisions:add records decision.recorded and the reducer projects it into decisions', () => {
    const bus = newBus()
    const result = add(bus, { [FILE]: BEFORE }, ['--card', '#807', '[owner] #807 stays owner-merged.'])
    expect(result).toMatchObject({ code: 0, err: [] })
    expect(rows(bus, `SELECT type, actor, card_id, dedupe_key, payload FROM events`)).toEqual([{
      type: 'decision.recorded',
      actor: 'owner',
      card_id: null,
      dedupe_key: 'decision.recorded:2',
      payload: JSON.stringify({ decision_id: 2, text: '#807 stays owner-merged.', scope: [807], source: 'owner' }),
    }])
    expect(rows(bus, 'SELECT * FROM decisions')).toEqual([])
    expect(bus.reduce('pending', projectionsOnTheFake())).toEqual({ applied: 1, rejected: 0 })
    expect(rows(bus, 'SELECT * FROM decisions')).toEqual([{ decision_id: 2, text: '#807 stays owner-merged.', scope: '[807]', source: 'owner', event_id: 1, until: null, supersedes: '[]', state: 'in-force' }])
    expect(bus.reduce('pending', projectionsOnTheFake())).toEqual({ applied: 0, rejected: 0 })
    expect(rows(bus, 'SELECT decision_id FROM decisions')).toEqual([{ decision_id: 2 }])
  })

  it('a decision.recorded whose actor is not owner is rejected', () => {
    const bus = newBus()
    for (const actor of ['policy', 'worker:answer:s1'])
      bus.append(recorded(1, [807], actor))
    bus.append(event('decision.recorded', { payload: { decision_id: 2, text: 'two', scope: [], source: 'operator' } }))
    expect(bus.reduce('pending', projectionsOnTheFake())).toEqual({ applied: 0, rejected: 3 })
    expect(rows(bus, 'SELECT * FROM decisions')).toEqual([])
    expect(rows(bus, `SELECT json_extract(payload, '$.reason') AS reason FROM events WHERE type = '${REJECTED}' ORDER BY id`).map(row => row.reason)).toEqual([
      'decision.recorded is the owner\'s, not policy\'s',
      'decision.recorded is the owner\'s, not worker:answer:s1\'s',
      'source is not owner',
    ])
  })

  it('a failed event write restores owner-decisions.md', () => {
    const bus = newBus()
    recordDecision(bus.db, { ts: TS, decisionId: 3, text: 'already on the bus', cards: [] }, DECISION_EVENT_READS)
    const before = { [FILE]: '# Owner decisions\n\n- D-1 · 2026-10-08 — one.\n- D-2 · 2026-10-08 — two.\n' }
    const taken = add(bus, before, ['--supersedes', 'D-1', '[owner] three.'])
    expect(taken.code).toBe(1)
    expect(taken.files).toEqual(before)
    expect(taken.err).toEqual([`[decisions] D-3 not recorded in the bus: decision.recorded:3 is already in the bus; ${FILE} restored as it was`])
    const archived = { ...before, [ARCHIVE]: '# Owner decisions archive\n\n' }
    bus.db.close()
    const closed = add(bus, archived, ['--supersedes', 'D-1', '[owner] three.'])
    expect(closed.code).toBe(1)
    expect(closed.files).toEqual(archived)
    expect(closed.err[0]).toMatch(/^\[decisions\] D-3 not recorded in the bus: .+; \/d\/owner-decisions\.md restored as it was$/)
  })

  it('a decisions.imported event already in the bus folds to the decisions it lists and a replay gives the same', () => {
    const bus = newBus()
    bus.append(event('decisions.imported', { actor: 'netwatch', payload: { sha256: 'historical', decisions: HISTORICAL_IMPORT } }))
    expect(bus.reduce('pending', projectionsOnTheFake())).toEqual({ applied: 1, rejected: 0 })
    expect(rows(bus, 'SELECT decision_id, text, scope, source FROM decisions ORDER BY decision_id')).toEqual([
      { decision_id: 2, text: '#807 stays owner-merged.', scope: '[807]', source: 'owner-decisions.md' },
      { decision_id: 77, text: 'Owner-PR мержится шиной по pass ревью воркера и зелёному CI.', scope: '[]', source: 'owner-decisions.md' },
    ])
    const projection = bus.dump()
    expect(bus.reduce('pending', projectionsOnTheFake())).toEqual({ applied: 0, rejected: 0 })
    expect(bus.dump()).toBe(projection)
    expect(bus.reduce('rebuild', projectionsOnTheFake())).toEqual({ applied: 1, rejected: 0 })
    expect(bus.dump()).toBe(projection)
  })

  it('decisions.imported is netwatch\'s and lists each decision once', () => {
    const bus = newBus()
    bus.append(event('decisions.imported', { actor: 'owner', payload: { decisions: [] } }))
    bus.append(event('decisions.imported', { actor: 'netwatch', payload: { decisions: [{ decision_id: 1, text: 'a', scope: [] }, { decision_id: 1, text: 'b', scope: [] }] } }))
    expect(bus.reduce('pending', projectionsOnTheFake())).toEqual({ applied: 0, rejected: 2 })
    expect(rows(bus, `SELECT json_extract(payload, '$.reason') AS reason FROM events WHERE type = '${REJECTED}' ORDER BY id`).map(row => row.reason)).toEqual([
      'decisions.imported is netwatch\'s, not owner\'s',
      'a decision_id is listed twice',
    ])
  })

  it('a decision naming a card stopped on question.owner returns it to queued', () => {
    const bus = newBus()
    bus.append(recorded(1, [810]))
    bus.append(stopped(807, 'question.owner'))
    bus.append(stopped(808, 'fault'))
    bus.append(stopped(809, 'question.owner'))
    bus.append(stopped(810, 'question.owner'))
    bus.append(recorded(2, [807, 808, 811], 'policy'))
    bus.append(recorded(3, [807, 808, 811]))
    expect(bus.reduce('pending', projectionsOnTheFake())).toEqual({ applied: 6, rejected: 1 })
    expect(rows(bus, 'SELECT card_id, state FROM cards ORDER BY card_id')).toEqual([
      { card_id: 807, state: 'queued' },
      { card_id: 808, state: 'stopped' },
      { card_id: 809, state: 'stopped' },
      { card_id: 810, state: 'stopped' },
    ])
  })
})
