import type { LeasedRound } from '../../supervisor/expected-time.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { BOARD_ALARM, CARD_ADMITTED, CARD_ANSWERED, CARD_SESSION_ENDED, CARD_STARTED, REVIEW_RECORDED, TASK_LEASED } from '../../core/events.js'
import { Rejection } from '../../core/stored-event.js'
import { InMemoryProcessTable } from '../../ports/process-table.js'
import { basisOf, coverageLines, expectedMinutes, NOT_ENOUGH_DATA, OVER_TIME, RoundOverTime, roundSamples, shapeOf } from '../../supervisor/expected-time.js'
import { StalledSessions } from '../../supervisor/stalled-sessions.js'
import { busOnFakeStore, leaseHolderReadsOnFakeStore } from '../bus/bus-fake.js'
import { cardTransitionsOnTheFake, mergeBench } from '../bus/merge-bench.js'

const LEASE_HOLDER_BUS = leaseHolderReadsOnFakeStore(Rejection)
const { appendEvent } = busOnFakeStore(DatabaseSync, Rejection)

const UNREAD_TREES = new InMemoryProcessTable({ cwds: { kind: 'unreadable', why: 'this test reads no card tree' } })

const UNMEASURED = 1951
const MEASURED = 1952
const ACTION = 'now: Bash pnpm test, running for 4 min'
const MINUTE_MS = 60_000
const RUN_MINUTES = 60

const benches: MergeBench[] = []

afterEach(() => {
  for (const bench of benches.splice(0))
    bench.close()
})

function body(card: number, shape: string): string {
  return `card: #${card} timed [implement/construct/${shape}/owner] · depends — · blocks —\n\nA timed round.\n`
}

function admitted(bench: MergeBench, card: number, shape: string): void {
  const text = body(card, shape)
  appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'policy', cardId: card, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:timed-${card}`, payload: { lane: 'lane-a', decision: 'auto', contour: shape.split('/')[1], depends: [], admission: `timed-${card}`, text, textSha: textSha(text) }, legacy: false })
}

function answered(bench: MergeBench, card: number, minutes: number, index: number): void {
  appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: CARD_ANSWERED, actor: 'worker:answer:node-1', cardId: card, pr: null, head: null, dedupeKey: `${CARD_ANSWERED}:timed-${card}-${index}`, payload: { minutes, session: `s-${index}` }, legacy: false })
}

function leased(bench: MergeBench, card: number): string {
  const taskKey = `answer:${card}:timed`
  const id = Number(bench.db.prepare('INSERT INTO events (ts, type, actor, card_id, pr, head, dedupe_key, legacy, payload) VALUES (?, ?, ?, ?, NULL, NULL, ?, 0, ?)').run(bench.clock.now().toISOString(), TASK_LEASED, 'worker:answer:node-1', card, `${TASK_LEASED}:${taskKey}:1`, JSON.stringify({ task_key: taskKey, queue: 'answer', lease_gen: 1 })).lastInsertRowid)
  bench.db.prepare(`INSERT INTO tasks (task_key, queue, card_id, pr, head, state, lease_gen, event_id) VALUES (?, 'answer', ?, NULL, NULL, 'leased', 1, ?)`).run(taskKey, card, id)
  return taskKey
}

function alarms(bench: MergeBench): { card_id: number, payload: Record<string, unknown> }[] {
  return (bench.db.prepare('SELECT card_id, payload FROM events WHERE type = ? ORDER BY id').all(BOARD_ALARM) as { card_id: number, payload: string }[]).map(row => ({ card_id: row.card_id, payload: JSON.parse(row.payload) as Record<string, unknown> }))
}

function room(): { bench: MergeBench, later: () => Date, start: string } {
  const bench = mergeBench()
  benches.push(bench)
  admitted(bench, UNMEASURED, 'S/cheap')
  admitted(bench, MEASURED, 'M/ladder')
  bench.tick()
  for (const [index, minutes] of [12, 18, 20].entries())
    answered(bench, MEASURED, minutes, index)
  appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: REVIEW_RECORDED, actor: 'worker:review:node-1', cardId: MEASURED, pr: 7, head: 'a'.repeat(40), dedupeKey: `${REVIEW_RECORDED}:timed`, payload: { verdict: 'pass', review_ms: 6 * MINUTE_MS }, legacy: true })
  leased(bench, UNMEASURED)
  leased(bench, MEASURED)
  const start = bench.clock.now().getTime()
  return { bench, later: () => new Date(start + RUN_MINUTES * MINUTE_MS), start: new Date(start).toISOString() }
}

describe('expected round time from the bus measurements', () => {
  it('reads size and contour from the card line', () => {
    expect(shapeOf(body(1, 'L/cheap').split('\n')[0]!)).toEqual({ size: 'L', contour: 'cheap' })
    expect(shapeOf(null)).toEqual({ size: '?', contour: '?' })
  })

  it('shows the coverage by size and contour before any expected time', () => {
    const { bench } = room()
    const samples = roundSamples(LEASE_HOLDER_BUS, bench.db)
    expect(expectedMinutes(samples, 'answer', { size: 'M', contour: 'ladder' })).toBe(20)
    expect(expectedMinutes(samples, 'answer', { size: 'S', contour: 'cheap' })).toBeNull()
    expect(coverageLines(samples)).toEqual(['answer M/ladder: 3 samples · expected within 20 min'])
    expect(coverageLines([])).toEqual([expect.stringContaining(NOT_ENOUGH_DATA)])
  })

  it('no sample gives not enough data and no alarm while a measured overrun raises over_time and the session runs on', () => {
    const { bench, later, start } = room()
    const asked: (string | null)[] = []
    const overTime = new RoundOverTime(LEASE_HOLDER_BUS, bench.db, later, (_card, session) => {
      asked.push(session)
      return ACTION
    })
    const stopped: string[] = []
    const sessions = new StalledSessions(bench.db, later, { cards: cardTransitionsOnTheFake(), trees: UNREAD_TREES, lifeOf: () => 'live', overTime, stop: session => stopped.push(session), spendOf: () => null, pulseOf: () => null })

    const rounds = [UNMEASURED, MEASURED].map(card => ({ lease: { taskKey: `answer:${card}:timed`, queue: 'answer' as const, cardId: card, pr: null, head: null, leaseGen: 1, actor: 'worker:answer:node-1' }, session: null, leasedAt: start }))
    const readings = overTime.readings(rounds)
    expect(readings.find(reading => reading.card === UNMEASURED)?.line).toContain(`${NOT_ENOUGH_DATA} for S/cheap (0 rounds measured), so no expected time and no warning`)
    expect(readings.find(reading => reading.card === MEASURED)?.line).toContain(`has run ${RUN_MINUTES} min past its expected 20 min for M/ladder`)

    const lines = sessions.step()

    expect(lines.filter(line => line.includes(OVER_TIME))).toEqual([expect.stringContaining(ACTION)])
    expect(alarms(bench)).toEqual([{ card_id: MEASURED, payload: expect.objectContaining({ reason: OVER_TIME, task_key: `answer:${MEASURED}:timed`, detail: expect.stringContaining(`the session runs on and is not stopped; ${ACTION}`) }) }])
    expect(stopped).toEqual([])
    expect(bench.db.prepare(`SELECT card_id, state FROM tasks WHERE queue = 'answer' ORDER BY card_id`).all()).toEqual([{ card_id: UNMEASURED, state: 'leased' }, { card_id: MEASURED, state: 'leased' }])
    expect(overTime.check(rounds)).toEqual([])
    expect(alarms(bench)).toHaveLength(1)
  })
})

describe('a launch round has an expected time per size', () => {
  const LAUNCH_M = [3101, 3102, 3103] as const
  const LAUNCH_L = 3104
  const LAUNCH_UNKNOWN = 3105

  function launchRound(bench: MergeBench, card: number, minutes: number, session: string, endSession: string = session): void {
    const start = bench.clock.now().getTime()
    appendEvent(bench.db, { ts: new Date(start).toISOString(), type: CARD_STARTED, actor: 'worker:launch:1', cardId: card, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${card}:${session}`, payload: { session, pid: card }, legacy: false })
    appendEvent(bench.db, { ts: new Date(start + minutes * MINUTE_MS).toISOString(), type: CARD_SESSION_ENDED, actor: 'worker:launch:1', cardId: card, pr: null, head: null, dedupeKey: `${CARD_SESSION_ENDED}:${card}:${session}`, payload: { session: endSession, stopped: false }, legacy: false })
  }

  function launchRoom(): MergeBench {
    const bench = mergeBench()
    benches.push(bench)
    for (const card of LAUNCH_M)
      admitted(bench, card, 'M/cheap')
    admitted(bench, LAUNCH_L, 'L/ladder')
    bench.tick()
    for (const [index, card] of LAUNCH_M.entries())
      launchRound(bench, card, [30, 40, 50][index]!, `launch-${card}`)
    launchRound(bench, LAUNCH_L, 999, 'one-session', 'another-session')
    return bench
  }

  it('measures each launch round from card.started to the card.session.ended of the same session', () => {
    const samples = roundSamples(LEASE_HOLDER_BUS, launchRoom().db).filter(sample => sample.kind === 'launch')
    expect(samples.map(sample => sample.minutes)).toEqual([30, 40, 50])
    expect(expectedMinutes(samples, 'launch', { size: 'M', contour: 'ladder' })).toBe(50)
  })

  it('takes the nearest measured size when the card size has too few launch rounds, and none for an unknown size', () => {
    const samples = roundSamples(LEASE_HOLDER_BUS, launchRoom().db)
    expect(expectedMinutes(samples, 'launch', { size: 'L', contour: 'ladder' })).toBe(50)
    expect(expectedMinutes(samples, 'launch', { size: 'XS', contour: 'cheap' })).toBe(50)
    expect(expectedMinutes(samples, 'launch', { size: '?', contour: '?' })).toBeNull()
  })

  it('a leased launch round reads its expected time and names the size it borrowed', () => {
    const bench = launchRoom()
    const leasedAt = bench.clock.now().toISOString()
    const round = (card: number): LeasedRound => ({ lease: { taskKey: `launch:${card}`, queue: 'launch', cardId: card, pr: null, head: null, leaseGen: 1, actor: 'worker:launch:1' }, session: null, leasedAt })
    const [borrowed, unknown] = new RoundOverTime(LEASE_HOLDER_BUS, bench.db, () => new Date(Date.parse(leasedAt) + 10 * MINUTE_MS), () => ACTION).readings([round(LAUNCH_L), round(LAUNCH_UNKNOWN)])
    expect(borrowed?.expected).toBe(50)
    expect(borrowed?.line).toContain('within its expected 50 min for L/ladder by the nearest measured size M (3 rounds measured)')
    expect(unknown?.expected).toBeNull()
    expect(unknown?.line).toContain(NOT_ENOUGH_DATA)
  })

  it('pairs one card.started with one end: a repeated card.session.ended of the same session measures nothing more', () => {
    const bench = launchRoom()
    const [card] = LAUNCH_M
    const started = bench.db.prepare('SELECT ts FROM events WHERE type = ? AND card_id = ?').get(CARD_STARTED, card) as { ts: string }
    appendEvent(bench.db, { ts: new Date(Date.parse(started.ts) + 80 * MINUTE_MS).toISOString(), type: CARD_SESSION_ENDED, actor: 'worker:launch:1', cardId: card, pr: null, head: null, dedupeKey: `${CARD_SESSION_ENDED}:${card}:again`, payload: { session: `launch-${card}`, stopped: false }, legacy: false })
    expect(roundSamples(LEASE_HOLDER_BUS, bench.db).filter(sample => sample.kind === 'launch').map(sample => sample.minutes)).toEqual([30, 40, 50])
  })

  it('a launch round of a known size gets its time by size alone, whatever its contour', () => {
    const samples = roundSamples(LEASE_HOLDER_BUS, launchRoom().db)
    expect(expectedMinutes(samples, 'launch', { size: 'M', contour: '?' })).toBe(50)
  })

  it('a size with one or two launch rounds of its own is too few and borrows the nearest measured size', () => {
    const samples = [...roundSamples(LEASE_HOLDER_BUS, launchRoom().db), { kind: 'launch' as const, size: 'L', contour: 'ladder', minutes: 5 }, { kind: 'launch' as const, size: 'L', contour: 'ladder', minutes: 6 }]
    expect(basisOf(samples, 'launch', { size: 'L', contour: 'ladder' }).size).toBe('M')
    expect(expectedMinutes(samples, 'launch', { size: 'L', contour: 'ladder' })).toBe(50)
  })

  it('on a tie between two neighbours a launch round borrows the larger size', () => {
    const of = (size: string, minutes: number) => Array.from({ length: 3 }, () => ({ kind: 'launch' as const, size, contour: 'cheap', minutes }))
    const samples = [...of('XS', 10), ...of('M', 60)]
    expect(basisOf(samples, 'launch', { size: 'S', contour: 'cheap' }).size).toBe('M')
    expect(expectedMinutes(samples, 'launch', { size: 'S', contour: 'cheap' })).toBe(60)
  })
})

describe('answer and review rounds keep their expected time per size and contour', () => {
  it('answer samples of one size and another contour do not count', () => {
    const of = (contour: string, minutes: number) => Array.from({ length: 3 }, () => ({ kind: 'answer' as const, size: 'M', contour, minutes }))
    const samples = [...of('ladder', 10), ...of('cheap', 90)]
    expect(basisOf(samples, 'answer', { size: 'M', contour: 'ladder' }).minutes).toEqual([10, 10, 10])
    expect(expectedMinutes(samples, 'answer', { size: 'M', contour: 'ladder' })).toBe(10)
  })
})
