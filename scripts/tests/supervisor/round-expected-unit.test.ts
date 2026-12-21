import type { LeasedRound } from '../../supervisor/expected-time.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { BOARD_ALARM, CARD_ADMITTED, CARD_SESSION_ENDED, CARD_STARTED, GATE_RUN } from '../../core/events.js'
import { Rejection } from '../../core/stored-event.js'
import { OVER_TIME, RoundOverTime, roundSamples } from '../../supervisor/expected-time.js'
import { STALLED_ACTOR } from '../../supervisor/stalled-sessions.js'
import { busOnFakeStore, leaseHolderReadsOnFakeStore } from '../bus/bus-fake.js'
import { mergeBench } from '../bus/merge-bench.js'

const LEASE_HOLDER_BUS = leaseHolderReadsOnFakeStore(Rejection)
const { appendEvent } = busOnFakeStore(DatabaseSync, Rejection)

const MINUTE_MS = 60_000
const SECOND_MS = 1000
const DAY_MINUTES = 24 * 60
const LAUNCHED = [4101, 4102, 4103] as const
const LAUNCHED_MINUTES = [10, 12, 15] as const
const EXPECTED_MINUTES = 15
const SWEPT_WINDOW_START = 4104
const SUPERSEDED_LAUNCH = 4105
const GATED = 4106
const GATE_SECONDS = 431
const GATE_MINUTES = 8
const STALE_START_MINUTES = 31_708
const HEAD = 'c'.repeat(40)
const ACTION = 'now: Bash pnpm test, running for 3 min'

const benches: MergeBench[] = []

afterEach(() => {
  for (const bench of benches.splice(0))
    bench.close()
})

function admitted(bench: MergeBench, card: number): void {
  const text = `card: #${card} unit [implement/construct/S/cheap/auto] · depends — · blocks —\n\nA launch round.\n`
  appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'policy', cardId: card, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:unit-${card}`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: `unit-${card}`, text, textSha: textSha(text) }, legacy: false })
}

function started(bench: MergeBench, card: number, atMs: number, session: string | null, pid: number | null, key: string): void {
  appendEvent(bench.db, { ts: new Date(atMs).toISOString(), type: CARD_STARTED, actor: 'worker:launch:1', cardId: card, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${key}`, payload: { session, ...(pid === null ? {} : { pid }) }, legacy: false })
}

function ended(bench: MergeBench, card: number, atMs: number, session: string | null, actor: string, key: string): void {
  appendEvent(bench.db, { ts: new Date(atMs).toISOString(), type: CARD_SESSION_ENDED, actor, cardId: card, pr: null, head: null, dedupeKey: `${CARD_SESSION_ENDED}:${key}`, payload: { session, stopped: false }, legacy: false })
}

function alarms(bench: MergeBench): number[] {
  return (bench.db.prepare('SELECT card_id FROM events WHERE type = ? ORDER BY id').all(BOARD_ALARM) as { card_id: number }[]).map(row => row.card_id)
}

function room(): { bench: MergeBench, round: LeasedRound, at: (minutes: number) => () => Date } {
  const bench = mergeBench()
  benches.push(bench)
  for (const card of [...LAUNCHED, SWEPT_WINDOW_START, SUPERSEDED_LAUNCH, GATED])
    admitted(bench, card)
  bench.tick()
  const nowMs = bench.clock.now().getTime()
  for (const [index, card] of LAUNCHED.entries()) {
    started(bench, card, nowMs, `launch-${card}`, 9000 + index, `launched-${card}`)
    ended(bench, card, nowMs + LAUNCHED_MINUTES[index]! * MINUTE_MS, `launch-${card}`, 'worker:launch:1', `launched-${card}`)
  }
  const staleMs = nowMs - STALE_START_MINUTES * MINUTE_MS
  started(bench, SWEPT_WINDOW_START, staleMs, 'window-session', null, 'window')
  ended(bench, SWEPT_WINDOW_START, nowMs, 'window-session', STALLED_ACTOR, 'window-swept')
  started(bench, SUPERSEDED_LAUNCH, staleMs, null, 9100, 'superseded-launch')
  started(bench, SUPERSEDED_LAUNCH, staleMs + MINUTE_MS, null, null, 'superseded-window')
  ended(bench, SUPERSEDED_LAUNCH, nowMs, null, STALLED_ACTOR, 'superseded-swept')
  const leasedMs = nowMs + MINUTE_MS
  const gateTs = new Date(leasedMs + 2 * MINUTE_MS).toISOString()
  appendEvent(bench.db, { ts: gateTs, type: GATE_RUN, actor: 'worker:gate:1', cardId: GATED, pr: null, head: HEAD, dedupeKey: `${GATE_RUN}:gate:${GATED}:${gateTs}`, payload: { source: 'gate', mode: 'layered', reason: 'closure', seconds: GATE_SECONDS, round: 'r-0', moduleFiles: false, tests: 1016 }, legacy: false })
  const round: LeasedRound = { lease: { taskKey: `launch:${GATED}`, queue: 'launch', cardId: GATED, pr: null, head: HEAD, leaseGen: 1, actor: 'worker:launch:1' }, session: null, leasedAt: new Date(leasedMs).toISOString() }
  return { bench, round, at: minutes => () => new Date(leasedMs + minutes * MINUTE_MS) }
}

describe('the expected launch round carries its unit: minutes from launched sessions plus the gate seconds', () => {
  it('an S card with a 431 s gate expects its round plus 431 s, in minutes not days', () => {
    const { bench, round, at } = room()

    const [reading] = new RoundOverTime(LEASE_HOLDER_BUS, bench.db, at(1), () => ACTION).readings([round])

    expect(roundSamples(LEASE_HOLDER_BUS, bench.db).filter(sample => sample.kind === 'launch').map(sample => sample.minutes)).toEqual([...LAUNCHED_MINUTES])
    expect(reading?.expected).toBe(EXPECTED_MINUTES)
    expect(reading?.gate).toEqual({ runs: 1, seconds: GATE_SECONDS, minutes: GATE_MINUTES })
    const limitMs = (reading!.expected! + reading!.gate.minutes) * MINUTE_MS
    const roundPlusGateMs = EXPECTED_MINUTES * MINUTE_MS + GATE_SECONDS * SECOND_MS
    expect(limitMs - roundPlusGateMs).toBeGreaterThanOrEqual(0)
    expect(limitMs - roundPlusGateMs).toBeLessThan(MINUTE_MS)
    expect(limitMs).toBeLessThan(DAY_MINUTES * MINUTE_MS)
  })

  it('over_time fires once the round passes its expected minutes plus the gate minutes', () => {
    const { bench, round, at } = room()
    const limitMinutes = EXPECTED_MINUTES + GATE_MINUTES

    expect(new RoundOverTime(LEASE_HOLDER_BUS, bench.db, at(limitMinutes), () => ACTION).check([round])).toEqual([])
    expect(new RoundOverTime(LEASE_HOLDER_BUS, bench.db, at(limitMinutes + 1), () => ACTION).check([round])).toEqual([expect.stringContaining(`${OVER_TIME}`)])
    expect(alarms(bench)).toEqual([GATED])
  })
})
