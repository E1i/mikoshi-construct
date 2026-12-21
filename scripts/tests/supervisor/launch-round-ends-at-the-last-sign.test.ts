import type { LeasedRound } from '../../supervisor/expected-time.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { CARD_ADMITTED, CARD_DROPPED, CARD_SESSION_ENDED, CARD_STARTED, SESSION_HEARTBEAT } from '../../core/events.js'
import { Rejection } from '../../core/stored-event.js'
import { RoundOverTime, roundSamples } from '../../supervisor/expected-time.js'
import { busOnFakeStore, leaseHolderReadsOnFakeStore } from '../bus/bus-fake.js'
import { mergeBench } from '../bus/merge-bench.js'

const LEASE_HOLDER_BUS = leaseHolderReadsOnFakeStore(Rejection)
const { appendEvent } = busOnFakeStore(DatabaseSync, Rejection)

const MINUTE_MS = 60_000
const SECOND_MS = 1000
const HEARTBEAT_EVERY_MINUTES = 1
const DROP_NOTICED_SECONDS = 25

interface LaunchRound {
  card: number
  contour: string
  lastSignMinutes: number | null
  endMinutes: number
}

const S_ROUNDS: readonly LaunchRound[] = [
  { card: 5101, contour: 'cheap', lastSignMinutes: null, endMinutes: 0.015 },
  { card: 5102, contour: 'cheap', lastSignMinutes: 3.8, endMinutes: 3.8 },
  { card: 5103, contour: 'cheap', lastSignMinutes: 30.5, endMinutes: 30.5 },
  { card: 5104, contour: 'cheap', lastSignMinutes: 36.7, endMinutes: 36.7 },
  { card: 5105, contour: 'cheap', lastSignMinutes: 29.6, endMinutes: 29.6 },
  { card: 5106, contour: 'cheap', lastSignMinutes: 27.6, endMinutes: 530.9 },
  { card: 5107, contour: 'ladder', lastSignMinutes: 1, endMinutes: 223 },
]
const XS_ROUNDS: readonly LaunchRound[] = [
  { card: 5201, contour: 'cheap', lastSignMinutes: 5, endMinutes: 5 },
  { card: 5202, contour: 'cheap', lastSignMinutes: 8, endMinutes: 8 },
]
const S_LEASED = 5301
const XS_LEASED = 5302
const EXPECTED_ON_BASE_MINUTES = 531
const EXPECTED_ON_HEAD_MINUTES = 37
const ROUNDS_ENDED_AT_THEIR_LAST_SIGN_MINUTES = [0.015, 1, 3.8, 27.6, 29.6, 30.5, 36.7]

const benches: MergeBench[] = []

afterEach(() => {
  for (const bench of benches.splice(0))
    bench.close()
})

function admitted(bench: MergeBench, card: number, size: string, contour: string): void {
  const text = `card: #${card} cleanup-${card} [implement/construct/${size}/${contour}/auto] · depends — · blocks —\n\nA launch round.\n`
  appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'policy', cardId: card, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:cleanup-${card}`, payload: { lane: 'lane-a', decision: 'auto', contour, depends: [], admission: `cleanup-${card}`, text, textSha: textSha(text) }, legacy: false })
}

function launchRound(bench: MergeBench, round: LaunchRound, startMs: number, pid: number): void {
  const session = `session-${round.card}`
  const at = (minutes: number): string => new Date(startMs + minutes * MINUTE_MS).toISOString()
  appendEvent(bench.db, { ts: at(0), type: CARD_STARTED, actor: 'worker:launch:1', cardId: round.card, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${round.card}`, payload: { session, pid }, legacy: false })
  const beatMinutes: number[] = []
  for (let minutes = HEARTBEAT_EVERY_MINUTES; round.lastSignMinutes !== null && minutes < round.lastSignMinutes; minutes += HEARTBEAT_EVERY_MINUTES)
    beatMinutes.push(minutes)
  if (round.lastSignMinutes !== null)
    beatMinutes.push(round.lastSignMinutes)
  for (const minutes of beatMinutes)
    appendEvent(bench.db, { ts: at(minutes), type: SESSION_HEARTBEAT, actor: 'worker:launch:1', cardId: round.card, pr: null, head: null, dedupeKey: `${SESSION_HEARTBEAT}:${round.card}:${minutes}`, payload: { task_key: `launch:${round.card}`, lease_gen: 1, session, context: 1000 }, legacy: false })
  const droppedMs = startMs + round.endMinutes * MINUTE_MS - DROP_NOTICED_SECONDS * SECOND_MS
  if (round.lastSignMinutes !== null && round.lastSignMinutes < round.endMinutes)
    appendEvent(bench.db, { ts: new Date(droppedMs).toISOString(), type: CARD_DROPPED, actor: 'owner', cardId: round.card, pr: null, head: null, dedupeKey: `${CARD_DROPPED}:${round.card}`, payload: {}, legacy: false })
  appendEvent(bench.db, { ts: at(round.endMinutes), type: CARD_SESSION_ENDED, actor: 'worker:launch:1', cardId: round.card, pr: null, head: null, dedupeKey: `${CARD_SESSION_ENDED}:${round.card}`, payload: { session, stopped: false }, legacy: false })
}

function lease(card: number, leasedAt: string): LeasedRound {
  return { lease: { taskKey: `launch:${card}`, queue: 'launch', cardId: card, pr: null, head: null, leaseGen: 1, actor: 'worker:launch:1' }, session: null, leasedAt }
}

function bus(): { bench: MergeBench, leasedAt: string } {
  const bench = mergeBench()
  benches.push(bench)
  for (const round of S_ROUNDS)
    admitted(bench, round.card, 'S', round.contour)
  for (const round of XS_ROUNDS)
    admitted(bench, round.card, 'XS', round.contour)
  admitted(bench, S_LEASED, 'S', 'cheap')
  admitted(bench, XS_LEASED, 'XS', 'cheap')
  bench.tick()
  const firstStartMs = bench.clock.now().getTime()
  for (const [index, round] of [...S_ROUNDS, ...XS_ROUNDS].entries())
    launchRound(bench, round, firstStartMs + index * 1000 * MINUTE_MS, 38_000 + index)
  return { bench, leasedAt: new Date(firstStartMs + 20_000 * MINUTE_MS).toISOString() }
}

describe('a launch round ends at the session\'s last sign, not at the drop-path end', () => {
  it('an S launch lease expects tens of minutes from the sessions\' real activity, and an XS one borrows the same by nearest size', () => {
    const { bench, leasedAt } = bus()
    const now = (): Date => new Date(Date.parse(leasedAt) + MINUTE_MS)

    const [s, xs] = new RoundOverTime(LEASE_HOLDER_BUS, bench.db, now, () => null).readings([lease(S_LEASED, leasedAt), lease(XS_LEASED, leasedAt)])

    const sMinutes = roundSamples(LEASE_HOLDER_BUS, bench.db).filter(sample => sample.kind === 'launch' && sample.size === 'S').map(sample => sample.minutes).sort((a, b) => a - b)
    expect(sMinutes.map(minutes => Math.round(minutes * 1000) / 1000)).toEqual(ROUNDS_ENDED_AT_THEIR_LAST_SIGN_MINUTES)
    expect(s?.expected).not.toBe(EXPECTED_ON_BASE_MINUTES)
    expect(s?.expected).toBe(EXPECTED_ON_HEAD_MINUTES)
    expect(xs?.basisSize).toBe('S')
    expect(xs?.expected).toBe(EXPECTED_ON_HEAD_MINUTES)
  })
})

interface SignedRound {
  card: number
  startSession: string | null
  beats: readonly { session: string, minutes: number }[]
  endMinutes: number
  measuredMinutes: number
}

const ROUND_END_MINUTES = 50
const SIGNED_ROUNDS: readonly SignedRound[] = [
  { card: 5401, startSession: 'a', beats: [{ session: 'b', minutes: 5 }], endMinutes: ROUND_END_MINUTES, measuredMinutes: ROUND_END_MINUTES },
  { card: 5402, startSession: 'a', beats: [{ session: 'a', minutes: 60 }], endMinutes: ROUND_END_MINUTES, measuredMinutes: ROUND_END_MINUTES },
  { card: 5403, startSession: 'a', beats: [{ session: 'a', minutes: -5 }], endMinutes: ROUND_END_MINUTES, measuredMinutes: ROUND_END_MINUTES },
  { card: 5404, startSession: null, beats: [{ session: 'a', minutes: 7 }], endMinutes: ROUND_END_MINUTES, measuredMinutes: 7 },
  { card: 5405, startSession: 'a', beats: [{ session: 'a', minutes: 10 }, { session: 'a', minutes: 5 }], endMinutes: ROUND_END_MINUTES, measuredMinutes: 10 },
]

function signedRound(bench: MergeBench, round: SignedRound, startMs: number, pid: number): void {
  const at = (minutes: number): string => new Date(startMs + minutes * MINUTE_MS).toISOString()
  const started = round.startSession === null ? { pid } : { session: round.startSession, pid }
  appendEvent(bench.db, { ts: at(0), type: CARD_STARTED, actor: 'worker:launch:1', cardId: round.card, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${round.card}`, payload: started, legacy: false })
  for (const [index, beat] of round.beats.entries())
    appendEvent(bench.db, { ts: at(beat.minutes), type: SESSION_HEARTBEAT, actor: 'worker:launch:1', cardId: round.card, pr: null, head: null, dedupeKey: `${SESSION_HEARTBEAT}:${round.card}:${index}`, payload: { task_key: `launch:${round.card}`, lease_gen: 1, session: beat.session, context: 1000 }, legacy: false })
  appendEvent(bench.db, { ts: at(round.endMinutes), type: CARD_SESSION_ENDED, actor: 'worker:launch:1', cardId: round.card, pr: null, head: null, dedupeKey: `${CARD_SESSION_ENDED}:${round.card}`, payload: { session: 'a', stopped: false }, legacy: false })
}

describe('a launch round takes the last sign of its own session, inside the round, at its latest time', () => {
  it('a sign of another session, a sign after the end or before the start is not the end; a sessionless start takes the ending session; an earlier sign arriving later keeps the latest', () => {
    const bench = mergeBench()
    benches.push(bench)
    const firstStartMs = bench.clock.now().getTime()
    for (const [index, round] of SIGNED_ROUNDS.entries())
      signedRound(bench, round, firstStartMs + index * 1000 * MINUTE_MS, 39_000 + index)

    const minutes = roundSamples(LEASE_HOLDER_BUS, bench.db).filter(sample => sample.kind === 'launch').map(sample => Math.round(sample.minutes * 1000) / 1000)
    expect(minutes).toEqual(SIGNED_ROUNDS.map(round => round.measuredMinutes))
  })
})
