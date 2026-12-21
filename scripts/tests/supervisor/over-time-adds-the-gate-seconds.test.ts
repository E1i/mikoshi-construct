import type { LeasedRound } from '../../supervisor/expected-time.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { BOARD_ALARM, CARD_ADMITTED, CARD_ANSWERED, GATE_RUN } from '../../core/events.js'
import { Rejection } from '../../core/stored-event.js'
import { OVER_TIME, RoundOverTime } from '../../supervisor/expected-time.js'
import { busOnFakeStore, leaseHolderReadsOnFakeStore } from '../bus/bus-fake.js'
import { mergeBench } from '../bus/merge-bench.js'

const LEASE_HOLDER_BUS = leaseHolderReadsOnFakeStore(Rejection)
const { appendEvent } = busOnFakeStore(DatabaseSync, Rejection)

const CARD = 2452
const OTHER_CARD = 2453
const EXPECTED_MINUTES = 20
const GATE_SECONDS = [543, 757] as const
const GATE_MINUTES = 22
const MINUTE_MS = 60_000
const ACTION = 'now: Bash pnpm test, running for 9 min'
const LEASE_HEAD = 'a'.repeat(40)
const OTHER_HEAD = 'b'.repeat(40)

const benches: MergeBench[] = []

afterEach(() => {
  for (const bench of benches.splice(0))
    bench.close()
})

function admitted(bench: MergeBench, card: number): void {
  const text = `card: #${card} gated [implement/construct/M/ladder/owner] · depends — · blocks —\n\nA gated round.\n`
  appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'policy', cardId: card, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:gated-${card}`, payload: { lane: 'lane-a', decision: 'auto', contour: 'ladder', depends: [], admission: `gated-${card}`, text, textSha: textSha(text) }, legacy: false })
}

function gateRun(bench: MergeBench, card: number, seconds: number, at: number, index: number, head: string = LEASE_HEAD): void {
  const ts = new Date(at).toISOString()
  appendEvent(bench.db, { ts, type: GATE_RUN, actor: 'worker:gate:1', cardId: card, pr: null, head, dedupeKey: `${GATE_RUN}:gate:${card}-${index}:${ts}`, payload: { source: 'gate', mode: 'layered', reason: 'closure', seconds, round: `r-${index}`, moduleFiles: false, tests: 1016 }, legacy: false })
}

function alarms(bench: MergeBench): { card_id: number, payload: Record<string, unknown> }[] {
  return (bench.db.prepare('SELECT card_id, payload FROM events WHERE type = ? ORDER BY id').all(BOARD_ALARM) as { card_id: number, payload: string }[]).map(row => ({ card_id: row.card_id, payload: JSON.parse(row.payload) as Record<string, unknown> }))
}

function room(): { bench: MergeBench, round: LeasedRound, at: (minutes: number) => () => Date } {
  const bench = mergeBench()
  benches.push(bench)
  admitted(bench, CARD)
  bench.tick()
  for (const [index, minutes] of [12, 18, EXPECTED_MINUTES].entries())
    appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: CARD_ANSWERED, actor: 'worker:answer:node-1', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ANSWERED}:gated-${index}`, payload: { minutes, session: `s-${index}` }, legacy: false })
  const start = bench.clock.now().getTime() + MINUTE_MS
  gateRun(bench, CARD, 900, start - MINUTE_MS, 0)
  gateRun(bench, OTHER_CARD, 900, start + MINUTE_MS, 1)
  gateRun(bench, CARD, 900, start + 2 * MINUTE_MS, 9, OTHER_HEAD)
  for (const [index, seconds] of GATE_SECONDS.entries())
    gateRun(bench, CARD, seconds, start + (index + 1) * 10 * MINUTE_MS, index + 2)
  const round: LeasedRound = { lease: { taskKey: `answer:${CARD}:gated`, queue: 'answer', cardId: CARD, pr: null, head: LEASE_HEAD, leaseGen: 1, actor: 'worker:answer:node-1' }, session: null, leasedAt: new Date(start).toISOString() }
  return { bench, round, at: minutes => () => new Date(start + minutes * MINUTE_MS) }
}

describe('a round is over_time only past its expected time plus its own gate seconds', () => {
  it('raises no alarm at expected + G minus one minute and one naming G past expected + G', () => {
    const { bench, round, at } = room()
    const limit = EXPECTED_MINUTES + GATE_MINUTES

    const [under] = new RoundOverTime(LEASE_HOLDER_BUS, bench.db, at(limit - 1), () => ACTION).readings([round])
    expect(under?.gate).toEqual({ runs: 2, seconds: 1300, minutes: GATE_MINUTES })
    expect(under?.line).toContain(`has run ${limit - 1} min within its expected ${EXPECTED_MINUTES} min`)
    expect(new RoundOverTime(LEASE_HOLDER_BUS, bench.db, at(limit - 1), () => ACTION).check([round])).toEqual([])
    expect(new RoundOverTime(LEASE_HOLDER_BUS, bench.db, at(limit), () => ACTION).check([round])).toEqual([])
    expect(alarms(bench)).toEqual([])

    const raised = new RoundOverTime(LEASE_HOLDER_BUS, bench.db, at(limit + 1), () => ACTION).check([round])

    const gateTerm = `plus its own gate G = ${GATE_MINUTES} min (1300 s in 2 ${GATE_RUN} events since the lease)`
    expect(raised).toEqual([expect.stringContaining(`has run ${limit + 1} min past its expected ${EXPECTED_MINUTES} min for M/ladder (3 rounds measured) ${gateTerm}`)])
    expect(alarms(bench)).toEqual([{ card_id: CARD, payload: expect.objectContaining({ reason: OVER_TIME, task_key: round.lease.taskKey, lease_gen: 1, detail: expect.stringContaining(gateTerm) }) }])
    expect(new RoundOverTime(LEASE_HOLDER_BUS, bench.db, at(limit + 30), () => ACTION).check([round])).toEqual([])
    expect(alarms(bench)).toHaveLength(1)
  })

  it('a round with no gate run keeps the expected time alone and its line names no gate', () => {
    const { bench, round, at } = room()
    const ungated = { ...round, lease: { ...round.lease, cardId: OTHER_CARD + 1 } }
    admitted(bench, ungated.lease.cardId)
    const [reading] = new RoundOverTime(LEASE_HOLDER_BUS, bench.db, at(EXPECTED_MINUTES + 1), () => ACTION).readings([ungated])
    expect(reading?.gate).toEqual({ runs: 0, seconds: 0, minutes: 0 })
    expect(reading?.line).not.toContain('gate')
  })
})
