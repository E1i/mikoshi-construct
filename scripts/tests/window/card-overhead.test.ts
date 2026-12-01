import type { CardOverheadRow, OverheadEvent } from '../../window/card-overhead.js'
import { describe, expect, it } from 'vitest'
import { ANSWER_STEP, CARD_CLOSED, CARD_CONTINUED, CARD_SESSION_ENDED, CARD_STARTED, MERGE_DONE } from '../../core/events.js'
import { overheadOf, overheadWarnings, PIPELINE_OVER_WORK, shapeDays, shapeOf, UNKNOWN_SHAPE } from '../../window/card-overhead.js'

const MINUTE_MS = 60_000
const START = Date.parse('2026-12-01T10:00:00.000Z')

function at(minute: number, type: string, data: Record<string, unknown> | null = null): OverheadEvent {
  return { type, ts: new Date(START + minute * MINUTE_MS).toISOString(), data }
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
  return { card, shape, workMs: workMinutes * MINUTE_MS, pipelineMs: pipelineMinutes * MINUTE_MS, totalMs: (workMinutes + pipelineMinutes) * MINUTE_MS, endedAt }
}

describe('card overhead telemetry', () => {
  it('work, pipeline and total of a card are computed from its bus events', () => {
    const merged = overheadOf(MERGED_CARD, START + 999 * MINUTE_MS)
    expect(merged).toEqual({ workMs: 35 * MINUTE_MS, pipelineMs: 85 * MINUTE_MS, totalMs: 120 * MINUTE_MS, endedAt: MERGED_CARD[5]!.ts })

    const inSession = overheadOf([at(0, CARD_STARTED), at(10, CARD_SESSION_ENDED), at(40, CARD_CONTINUED)], START + 50 * MINUTE_MS)
    expect(inSession).toEqual({ workMs: 20 * MINUTE_MS, pipelineMs: 30 * MINUTE_MS, totalMs: 50 * MINUTE_MS, endedAt: null })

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
    expect(reopened).toEqual({ workMs: 10 * MINUTE_MS, pipelineMs: 40 * MINUTE_MS, totalMs: 50 * MINUTE_MS, endedAt: null })
  })

  it('a second session opening while one is open does not restart the session clock', () => {
    const twice = overheadOf([at(0, CARD_STARTED), at(10, CARD_CONTINUED), at(30, CARD_SESSION_ENDED)], START + 60 * MINUTE_MS)
    expect(twice).toEqual({ workMs: 30 * MINUTE_MS, pipelineMs: 30 * MINUTE_MS, totalMs: 60 * MINUTE_MS, endedAt: null })
  })

  it('an answer step or an end before the first session opening is ignored', () => {
    const early = overheadOf([at(-30, ANSWER_STEP, { seconds: 600 }), at(-20, MERGE_DONE), at(0, CARD_CONTINUED), at(10, CARD_SESSION_ENDED)], START + 40 * MINUTE_MS)
    expect(early).toEqual({ workMs: 10 * MINUTE_MS, pipelineMs: 30 * MINUTE_MS, totalMs: 40 * MINUTE_MS, endedAt: null })
  })

  it('work over the total is capped at the total, so pipeline never goes negative', () => {
    const capped = overheadOf([at(0, CARD_STARTED), at(10, CARD_SESSION_ENDED), at(15, ANSWER_STEP, { seconds: 3_600 }), at(20, MERGE_DONE)], START + 99 * MINUTE_MS)
    expect(capped).toEqual({ workMs: 20 * MINUTE_MS, pipelineMs: 0, totalMs: 20 * MINUTE_MS, endedAt: at(20, MERGE_DONE).ts })
  })

  it('the daily summary sorts the shapes of one day', () => {
    const days = shapeDays([row(1, 1, 1, '2026-12-01T11:00:00.000Z', 'probe'), row(2, 1, 1, '2026-12-01T11:00:00.000Z', 'implement')])
    expect(days.map(day => day.shape)).toEqual(['implement', 'probe'])
  })

  it('the daily summary sums finished cards per day and shape', () => {
    const days = shapeDays([row(1, 10, 30, '2026-12-01T11:00:00.000Z'), row(2, 20, 10, '2026-12-01T12:00:00.000Z'), row(3, 5, 5, '2026-12-01T12:00:00.000Z', 'probe'), row(4, 99, 99)])
    expect(days).toEqual([
      { day: '2026-12-01', shape: 'implement/construct/S/cheap/auto', cards: 2, workMs: 30 * MINUTE_MS, pipelineMs: 40 * MINUTE_MS, totalMs: 70 * MINUTE_MS },
      { day: '2026-12-01', shape: 'probe', cards: 1, workMs: 5 * MINUTE_MS, pipelineMs: 5 * MINUTE_MS, totalMs: 10 * MINUTE_MS },
    ])
  })
})
