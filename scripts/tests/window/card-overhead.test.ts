import type { CardOverhead, CardOverheadRow, LedgerEvent, OverheadEvent } from '../../window/card-overhead.js'
import { describe, expect, it } from 'vitest'
import { ANSWER_STEP, CARD_CLOSED, CARD_CONTINUED, CARD_SESSION_ENDED, CARD_STARTED, GATE_RUN, MERGE_DONE, OWNER_WAIT_CLOSED, OWNER_WAIT_OPENED, PR_OBSERVED, REVIEW_RECORDED, SESSION_HEARTBEAT } from '../../core/events/events.js'
import { foldBeats, overheadOf, overheadWarnings, PIPELINE_OVER_WORK, shapeDays, shapeOf, UNKNOWN_SHAPE } from '../../window/card-overhead.js'

const MINUTE_MS = 60_000
const START = Date.parse('2026-12-01T10:00:00.000Z')

function at(minute: number, type: string, data: Record<string, unknown> | null = null): OverheadEvent {
  return { type, ts: new Date(START + minute * MINUTE_MS).toISOString(), data }
}

function overhead(fields: Partial<CardOverhead>): CardOverhead {
  return { workMs: 0, gatesMs: 0, reviewMs: 0, answerMs: 0, waitMs: 0, ciMs: 0, pipelineMs: 0, totalMs: 0, endedAt: null, ...fields }
}

const MERGED_CARD: OverheadEvent[] = [
  at(0, CARD_STARTED),
  at(20, CARD_SESSION_ENDED),
  at(50, CARD_CONTINUED),
  at(60, CARD_SESSION_ENDED),
  at(80, ANSWER_STEP, { step: 'session', seconds: 300 }),
  at(120, MERGE_DONE),
  at(200, CARD_CONTINUED),
]

function row(card: number, workMinutes: number, pipelineMinutes: number, endedAt: string | null = null, shape = 'implement/construct/S/cheap/auto'): CardOverheadRow {
  return { card, shape, ...overhead({ workMs: workMinutes * MINUTE_MS, gatesMs: pipelineMinutes * MINUTE_MS, pipelineMs: pipelineMinutes * MINUTE_MS, totalMs: (workMinutes + pipelineMinutes) * MINUTE_MS, endedAt }) }
}

describe('card overhead telemetry', () => {
  it('work, pipeline and total of a card are computed from its bus events', () => {
    const merged = overheadOf(MERGED_CARD, START + 999 * MINUTE_MS)
    expect(merged).toEqual(overhead({ workMs: 30 * MINUTE_MS, answerMs: 5 * MINUTE_MS, pipelineMs: 5 * MINUTE_MS, totalMs: 120 * MINUTE_MS, endedAt: MERGED_CARD[5]!.ts }))

    const inSession = overheadOf([at(0, CARD_STARTED), at(10, CARD_SESSION_ENDED), at(40, CARD_CONTINUED)], START + 50 * MINUTE_MS)
    expect(inSession).toEqual(overhead({ workMs: 20 * MINUTE_MS, totalMs: 50 * MINUTE_MS }))

    expect(overheadOf([at(0, MERGE_DONE)], START)).toBeNull()
    expect(shapeOf('#2518 overhead-telemetry-on-the-board [implement/construct/M/cheap/auto] · depends —\nbody')).toBe('implement/construct/M/cheap/auto')
    expect(shapeOf(undefined)).toBe(UNKNOWN_SHAPE)
  })

  it('pipeline over twice the work raises a board warning and nothing else', () => {
    const rows = [row(1, 10, 10 * PIPELINE_OVER_WORK + 1), row(2, 10, 10 * PIPELINE_OVER_WORK), row(3, 30, 5)]
    const warnings = overheadWarnings(rows)
    expect(warnings).toEqual([{ level: 'amber', text: '#1 pipeline 21 min is over 2 × its work 10 min (total 31 min) · telemetry only, nothing waits on it' }])
    expect(warnings.every(warning => Object.keys(warning).sort().join() === 'level,text')).toBe(true)
    expect(rows.map(each => each.card)).toEqual([1, 2, 3])
  })

  it('a card started again after it closed is measured from its latest start', () => {
    const reopened = overheadOf([at(0, CARD_STARTED), at(10, CARD_SESSION_ENDED), at(20, CARD_CLOSED), at(100, CARD_STARTED), at(110, CARD_SESSION_ENDED)], START + 150 * MINUTE_MS)
    expect(reopened).toEqual(overhead({ workMs: 10 * MINUTE_MS, totalMs: 50 * MINUTE_MS }))
  })

  it('a second session opening while one is open does not restart the session clock', () => {
    const twice = overheadOf([at(0, CARD_STARTED), at(10, CARD_CONTINUED), at(30, CARD_SESSION_ENDED)], START + 60 * MINUTE_MS)
    expect(twice).toEqual(overhead({ workMs: 30 * MINUTE_MS, totalMs: 60 * MINUTE_MS }))
  })

  it('an answer step or an end before the first session opening is ignored', () => {
    const early = overheadOf([at(-30, ANSWER_STEP, { seconds: 600 }), at(-20, MERGE_DONE), at(0, CARD_CONTINUED), at(10, CARD_SESSION_ENDED)], START + 40 * MINUTE_MS)
    expect(early).toEqual(overhead({ workMs: 10 * MINUTE_MS, totalMs: 40 * MINUTE_MS }))
  })

  it('work over the total is capped at the total, so pipeline never goes negative', () => {
    const capped = overheadOf([at(0, CARD_STARTED), at(10, CARD_SESSION_ENDED), at(15, ANSWER_STEP, { seconds: 3_600 }), at(20, MERGE_DONE)], START + 99 * MINUTE_MS)!
    expect(capped.totalMs).toBe(20 * MINUTE_MS)
    expect(capped.workMs).toBeLessThanOrEqual(capped.totalMs)
    expect(capped.pipelineMs).toBeGreaterThanOrEqual(0)
    expect(capped.pipelineMs).toBeLessThanOrEqual(capped.totalMs)
  })

  it('a card with one 600 s gate and one 300 s review shows pipeline of at least 15 min', () => {
    const card = overheadOf([at(0, CARD_STARTED), at(10, GATE_RUN, { seconds: 600 }), at(30, REVIEW_RECORDED, { review_ms: 300_000 })], START + 60 * MINUTE_MS)!
    expect(card.pipelineMs).toBeGreaterThanOrEqual(15 * MINUTE_MS)
    expect(card.workMs).toBe(50 * MINUTE_MS)
    expect(card.totalMs).toBe(60 * MINUTE_MS)
  })

  it('a gate outside a session counts in pipeline and takes nothing from work', () => {
    const card = overheadOf([at(0, CARD_STARTED), at(20, CARD_SESSION_ENDED), at(30, GATE_RUN, { seconds: 300 }), at(60, MERGE_DONE)], START + 99 * MINUTE_MS)
    expect(card).toEqual(overhead({ workMs: 20 * MINUTE_MS, gatesMs: 5 * MINUTE_MS, pipelineMs: 5 * MINUTE_MS, totalMs: 60 * MINUTE_MS, endedAt: at(60, MERGE_DONE).ts }))
  })

  it('an owner wait counts from its opening to the closing of the same id, or to the end while open', () => {
    const card = overheadOf([
      at(0, CARD_STARTED),
      at(10, CARD_SESSION_ENDED),
      at(20, OWNER_WAIT_OPENED, { id: 'Q1' }),
      at(25, OWNER_WAIT_CLOSED, { id: 'Q9' }),
      at(50, OWNER_WAIT_CLOSED, { id: 'Q1' }),
      at(70, OWNER_WAIT_OPENED, { id: 'Q2' }),
      at(90, MERGE_DONE),
    ], START + 999 * MINUTE_MS)
    expect(card).toEqual(overhead({ workMs: 10 * MINUTE_MS, waitMs: 50 * MINUTE_MS, pipelineMs: 50 * MINUTE_MS, totalMs: 90 * MINUTE_MS, endedAt: at(90, MERGE_DONE).ts }))
  })

  it('ci counts from a pending reading to the next settled one, and to now while it runs', () => {
    const card = overheadOf([
      at(0, CARD_STARTED),
      at(10, CARD_SESSION_ENDED),
      at(12, PR_OBSERVED, { ci: 'pending' }),
      at(15, PR_OBSERVED, { ci: 'pending' }),
      at(30, PR_OBSERVED, { ci: 'green' }),
      at(40, PR_OBSERVED, { ci: 'pending' }),
    ], START + 50 * MINUTE_MS)
    expect(card).toEqual(overhead({ workMs: 10 * MINUTE_MS, ciMs: 28 * MINUTE_MS, pipelineMs: 28 * MINUTE_MS, totalMs: 50 * MINUTE_MS }))
  })

  it('answer rounds count in pipeline, not in work', () => {
    const card = overheadOf([at(0, CARD_STARTED), at(10, CARD_SESSION_ENDED), at(40, ANSWER_STEP, { step: 'session', seconds: 900 }), at(60, MERGE_DONE)], START + 99 * MINUTE_MS)
    expect(card).toEqual(overhead({ workMs: 10 * MINUTE_MS, answerMs: 15 * MINUTE_MS, pipelineMs: 15 * MINUTE_MS, totalMs: 60 * MINUTE_MS, endedAt: at(60, MERGE_DONE).ts }))
  })

  it('a step session beat counts toward the role its session started with', () => {
    const beat = (id: number, minute: number, data: Record<string, unknown>): LedgerEvent => ({ ...at(minute, SESSION_HEARTBEAT, data), id, card_id: 7, pr: null })
    const tallies = foldBeats(new Map(), [
      beat(1, 0, { step: 'answer', session: 's-answer' }),
      beat(2, 5, { step: 'session', session: 's-answer', model: 'opus', spent: 4 }),
      beat(3, 9, { step: 'session', session: 's-answer', model: 'opus', spent: 6 }),
      beat(4, 10, { step: 'session', session: 's-unknown', model: 'opus', spent: 1 }),
      beat(5, 11, { step: 'session', model: 'opus', spent: 1 }),
    ])
    expect([...tallies.values()]).toEqual([{ session: 's-answer', role: 'answer', card: 7, model: 'opus', spent: 6, lastTs: at(9, SESSION_HEARTBEAT).ts }])
  })

  it('the daily summary sorts the shapes of one day', () => {
    const days = shapeDays([row(1, 1, 1, '2026-12-01T11:00:00.000Z', 'probe'), row(2, 1, 1, '2026-12-01T11:00:00.000Z', 'implement')])
    expect(days.map(day => day.shape)).toEqual(['implement', 'probe'])
  })

  it('the daily summary sums finished cards per day and shape', () => {
    const days = shapeDays([row(1, 10, 30, '2026-12-01T11:00:00.000Z'), row(2, 20, 10, '2026-12-01T12:00:00.000Z'), row(3, 5, 5, '2026-12-01T12:00:00.000Z', 'probe'), row(4, 99, 99)])
    expect(days).toEqual([
      { day: '2026-12-01', shape: 'implement/construct/S/cheap/auto', cards: 2, normMs: 30 * MINUTE_MS, ...overhead({ workMs: 30 * MINUTE_MS, gatesMs: 40 * MINUTE_MS, pipelineMs: 40 * MINUTE_MS, totalMs: 70 * MINUTE_MS }), endedAt: undefined },
      { day: '2026-12-01', shape: 'probe', cards: 1, normMs: null, ...overhead({ workMs: 5 * MINUTE_MS, gatesMs: 5 * MINUTE_MS, pipelineMs: 5 * MINUTE_MS, totalMs: 10 * MINUTE_MS }), endedAt: undefined },
    ])
  })
})
