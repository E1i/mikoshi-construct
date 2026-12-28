import type { DatabaseSync } from 'node:sqlite'
import type { BusEventDraft } from '../../core/ports/bus-contract.js'
import type { CloseBus, CloseRepository } from '../../core/repositories/close-repository.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BACKFILL_SOURCE } from '../../core/card/backfill-source.js'
import { CARD_ADMITTED, CARD_CLOSED, CARD_STARTED, CARD_VERIFIED, REVIEW_RECORDED, SESSION_HEARTBEAT } from '../../core/events/events.js'
import { closeBusFileOf, closeRepositoryOf } from '../../core/repositories/close-repository.js'
import { CLOSE_BUS } from '../bus/close-detection.js'
import { mergeBench } from '../bus/merge-bench.js'

const CARD = 7
const OTHER_CARD = 8
const TS = '2026-12-24T10:00:00.000Z'
const LATER = '2026-12-24T11:00:00.000Z'
const LEASE: Parameters<CloseRepository['assertHeld']>[0] = { taskKey: 'close:7', queue: 'close', cardId: CARD, pr: null, head: null, leaseGen: 1, actor: 'worker:close:w' }
const TRANSITIONS = { appendedOnCard: () => true }

const benches: MergeBench[] = []
const places: string[] = []

afterEach(() => {
  for (const bench of benches.splice(0))
    bench.close()
  for (const place of places.splice(0))
    rmSync(place, { recursive: true, force: true })
})

function benchDb(): DatabaseSync {
  const bench = mergeBench()
  benches.push(bench)
  return bench.db
}

let keys = 0

function event(type: string, fields: Partial<BusEventDraft> = {}): BusEventDraft {
  keys += 1
  return { ts: TS, type, actor: 'worker:test:1', cardId: CARD, pr: null, head: null, dedupeKey: `${type}:${keys}`, payload: {}, legacy: false, ...fields } as BusEventDraft
}

function holds(value: unknown, db: DatabaseSync): boolean {
  return value === db || (typeof value === 'object' && value !== null && Object.values(value).some(each => holds(each, db)))
}

describe('the close repository', () => {
  it('the close repository answers whether a card is closed without handing out the connection', () => {
    const db = benchDb()
    const closes = closeRepositoryOf(db, CLOSE_BUS)
    expect(closes.cardClosed(CARD)).toBe(false)
    closes.append(event(CARD_CLOSED, { payload: { verification: 'run' } }))
    expect(closes.cardClosed(CARD)).toBe(true)
    expect(closes.cardClosed(OTHER_CARD)).toBe(false)
    expect(holds(closes, db)).toBe(false)
    expect(holds({ inside: { db } }, db)).toBe(true)
  })

  it('a probe is to be closed from its report until its close, and its report stays readable after it', () => {
    const closes = closeRepositoryOf(benchDb(), CLOSE_BUS)
    closes.append(event(CARD_VERIFIED, { cardId: OTHER_CARD, payload: { verification: 'run' } }))
    closes.append(event(CARD_VERIFIED, { payload: { verification: 'run', report: '/reports/old.md' } }))
    closes.append(event(CARD_VERIFIED, { payload: { verification: 'measurement', report: '/reports/7.md' } }))
    expect(closes.probesToClose()).toEqual([CARD])
    expect(closes.probeClosingOf(CARD)).toEqual({ verification: 'measurement', report: '/reports/7.md' })
    expect(closes.probeClosingOf(OTHER_CARD)).toEqual({ verification: null, report: '' })
    expect(closes.closedProbeReports()).toEqual(new Map())
    closes.append(event(CARD_CLOSED, { payload: { verification: 'measurement', report: '/reports/7.md' } }))
    closes.append(event(CARD_CLOSED, { cardId: OTHER_CARD, payload: { verification: 'run', report: '' } }))
    expect(closes.probesToClose()).toEqual([])
    expect(closes.closedProbeReports()).toEqual(new Map([[CARD, '/reports/7.md']]))
    expect(closes.closedSinceTheLastRevive(CARD)).toBe(true)
  })

  it('the work on a card is its heartbeats, its reviews and its first start', () => {
    const closes = closeRepositoryOf(benchDb(), CLOSE_BUS)
    expect(closes.workOn(CARD)).toEqual({ heartbeats: [], reviews: 0, started: null })
    closes.append(event(CARD_STARTED, { payload: { session: 's' } }))
    closes.append(event(CARD_STARTED, { ts: LATER, payload: { session: 't' } }))
    closes.append(event(SESSION_HEARTBEAT, { payload: { step: 'edit' } }))
    closes.append(event(REVIEW_RECORDED, { pr: 40, payload: { verdict: 'pass' } }))
    closes.append(event(REVIEW_RECORDED, { cardId: OTHER_CARD, pr: 41, payload: { verdict: 'pass' } }))
    expect(closes.workOn(CARD)).toEqual({ heartbeats: [{ step: 'edit' }], reviews: 1, started: TS })
    expect(closes.startedRows().map(row => row.ts)).toEqual([TS, LATER])
  })

  it('a session beat counts from its moment on and only for that session', () => {
    const closes = closeRepositoryOf(benchDb(), CLOSE_BUS)
    closes.append(event(SESSION_HEARTBEAT, { actor: 'worker:session:abc' }))
    expect(closes.sessionBeatSince('abc', TS)).toBe(true)
    expect(closes.sessionBeatSince('abc', LATER)).toBe(false)
    expect(closes.sessionBeatSince('xyz', TS)).toBe(false)
  })

  it('the latest admission with a card passes over a backfill and an admission that names no card', () => {
    const closes = closeRepositoryOf(benchDb(), CLOSE_BUS)
    expect(closes.latestAdmittedWithACard(CARD)).toBeUndefined()
    closes.append(event(CARD_ADMITTED, { payload: { card: 'first' } }))
    closes.append(event(CARD_ADMITTED, { payload: { card: 'second' } }))
    closes.append(event(CARD_ADMITTED, { payload: { card: 'filled in', source: BACKFILL_SOURCE } }))
    closes.append(event(CARD_ADMITTED, { payload: { lane: 'lane-1' } }))
    expect(closes.latestAdmittedWithACard(CARD)?.data?.card).toBe('second')
  })

  it('a tree is leased only while a lease of its card runs, and is not reused while the card is stopped', () => {
    const db = benchDb()
    const leasedUntil = (lease_until: string | null): CloseRepository => closeRepositoryOf(db, { ...CLOSE_BUS, leasedTasksOfCard: (given, card) => given === db && card === CARD ? [{ lease_until }] : [] })
    expect(leasedUntil(LATER).treeLeasedAt(CARD, TS)).toBe(true)
    expect(leasedUntil(LATER).treeLeasedAt(OTHER_CARD, TS)).toBe(false)
    expect(leasedUntil(TS).treeLeasedAt(CARD, TS)).toBe(false)
    expect(leasedUntil(null).treeLeasedAt(CARD, TS)).toBe(false)
    const closes = closeRepositoryOf(db, CLOSE_BUS)
    expect([closes.cardStateOf(CARD), closes.treeMayBeReused(CARD)]).toEqual([null, true])
    db.prepare('INSERT INTO cards (card_id, state, event_id) VALUES (?, \'stopped\', 1)').run(CARD)
    expect([closes.cardStateOf(CARD), closes.treeMayBeReused(CARD)]).toEqual(['stopped', false])
  })

  it('every task operation hands its own arguments to the port on the bound connection', () => {
    const db = benchDb()
    const stillDue = vi.fn()
    const port = {
      ...CLOSE_BUS,
      assertHeld: vi.fn<CloseBus['assertHeld']>(),
      completeTask: vi.fn<CloseBus['completeTask']>((_db, _cards, _ts, _lease, _outcome, due) => due?.(db)),
      failTask: vi.fn<CloseBus['failTask']>(() => 'withdrawn'),
      releaseTask: vi.fn<CloseBus['releaseTask']>(),
      mergeCommitOf: vi.fn<CloseBus['mergeCommitOf']>(() => 'c0ffee'),
    }
    const closes = closeRepositoryOf(db, port)
    const outcome = [event(CARD_CLOSED)]
    const failure = { reason: 'no_verification', withdraw: false }
    closes.assertHeld(LEASE)
    closes.complete(TRANSITIONS, TS, LEASE, outcome, stillDue)
    expect(closes.fail(TRANSITIONS, TS, LEASE, failure, 60, outcome)).toBe('withdrawn')
    closes.release(TRANSITIONS, TS, LEASE, 'the node retires')
    expect(closes.mergeCommitOf(40)).toBe('c0ffee')
    expect(port.assertHeld).toHaveBeenCalledExactlyOnceWith(db, LEASE)
    expect(port.completeTask).toHaveBeenCalledExactlyOnceWith(db, TRANSITIONS, TS, LEASE, outcome, expect.any(Function))
    expect(stillDue).toHaveBeenCalledExactlyOnceWith()
    expect(port.failTask).toHaveBeenCalledExactlyOnceWith(db, TRANSITIONS, TS, LEASE, failure, 60, outcome)
    expect(port.releaseTask).toHaveBeenCalledExactlyOnceWith(db, TRANSITIONS, TS, LEASE, 'the node retires')
    expect(port.mergeCommitOf).toHaveBeenCalledExactlyOnceWith(db, 40)
  })

  it('a bus file is read only when it is there, and a write leaves its connection closed', () => {
    const place = mkdtempSync(path.join(tmpdir(), 'close-bus-file-'))
    places.push(place)
    const file = path.join(place, 'bus.db')
    const opened: DatabaseSync[] = []
    const bus = closeBusFileOf({ ...CLOSE_BUS, open: (at) => {
      const db = CLOSE_BUS.open(at)
      opened.push(db)
      return db
    } }, file)
    expect(bus.read('absent', () => 'read')).toBe('absent')
    expect(bus.ghostLines()).toEqual([])
    expect(existsSync(file)).toBe(false)
    bus.append(event(CARD_VERIFIED, { pr: 40, payload: { verification: 'run' } }))
    expect(bus.read<unknown>('absent', closes => closes.verifiedRows().map(row => [row.card_id, row.pr]))).toEqual([[CARD, 40]])
    expect(opened.map(db => db.isOpen)).toEqual([false])
  })
})
