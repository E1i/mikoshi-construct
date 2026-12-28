import type { CardOverheadRow, OverheadEvent } from '../../window/card-overhead.js'
import { describe, expect, it } from 'vitest'
import { ANSWER_STEP, CARD_CONTINUED, CARD_SESSION_ENDED, CARD_STARTED, GATE_RUN, MERGE_DONE, OWNER_WAIT_CLOSED, OWNER_WAIT_OPENED, PR_OBSERVED, REVIEW_RECORDED } from '../../core/events/events.js'
import { normMsOf, overheadOf, shapeDays } from '../../window/card-overhead.js'

const MINUTE_MS = 60_000
const START = Date.parse('2026-12-01T10:00:00.000Z')

function at(minute: number, type: string, data: Record<string, unknown> | null = null): OverheadEvent {
  return { type, ts: new Date(START + minute * MINUTE_MS).toISOString(), data }
}

const EVERY_PART: OverheadEvent[] = [
  at(0, CARD_STARTED),
  at(5, GATE_RUN, { seconds: 120 }),
  at(20, CARD_SESSION_ENDED),
  at(21, GATE_RUN, { seconds: 180 }),
  at(22, PR_OBSERVED, { ci: 'pending' }),
  at(29, PR_OBSERVED, { ci: 'green' }),
  at(30, REVIEW_RECORDED, { review_ms: 240_000 }),
  at(35, OWNER_WAIT_OPENED, { id: 'Q1' }),
  at(46, OWNER_WAIT_CLOSED, { id: 'Q1' }),
  at(50, ANSWER_STEP, { step: 'session', seconds: 360 }),
  at(60, CARD_CONTINUED),
  at(68, CARD_SESSION_ENDED),
  at(90, MERGE_DONE),
]

function row(card: number, shape: string, endedAt: string, minutes: number): CardOverheadRow {
  const ms = minutes * MINUTE_MS
  return { card, shape, endedAt, workMs: ms, gatesMs: 2 * ms, reviewMs: 3 * ms, answerMs: 4 * ms, waitMs: 5 * ms, ciMs: 6 * ms, pipelineMs: 20 * ms, totalMs: 21 * ms }
}

describe('the overhead cost split', () => {
  it('each part of a card equals its own input events, and the parts sum to work plus the old pipeline', () => {
    const card = overheadOf(EVERY_PART, START + 999 * MINUTE_MS)!
    expect({ gatesMs: card.gatesMs, reviewMs: card.reviewMs, answerMs: card.answerMs, waitMs: card.waitMs, ciMs: card.ciMs }).toEqual({
      gatesMs: 5 * MINUTE_MS,
      reviewMs: 4 * MINUTE_MS,
      answerMs: 6 * MINUTE_MS,
      waitMs: 11 * MINUTE_MS,
      ciMs: 7 * MINUTE_MS,
    })
    expect(card.workMs).toBe(26 * MINUTE_MS)
    expect(card.pipelineMs).toBe(33 * MINUTE_MS)
    expect(card.totalMs).toBe(90 * MINUTE_MS)
    expect(card.gatesMs + card.reviewMs + card.answerMs + card.waitMs + card.ciMs).toBe(card.pipelineMs)
  })

  it('a card with no pipeline event carries every pipeline part as zero', () => {
    const card = overheadOf([at(0, CARD_STARTED), at(10, CARD_SESSION_ENDED)], START + 20 * MINUTE_MS)!
    expect([card.gatesMs, card.reviewMs, card.answerMs, card.waitMs, card.ciMs, card.pipelineMs]).toEqual([0, 0, 0, 0, 0, 0])
  })

  it('two owner waits open at the same time count their shared minutes once', () => {
    const waitMinutes = (...waits: OverheadEvent[]): number => overheadOf([at(0, CARD_STARTED), at(10, CARD_SESSION_ENDED), ...waits, at(90, MERGE_DONE)], START + 999 * MINUTE_MS)!.waitMs / MINUTE_MS
    const opened = (minute: number, id: string): OverheadEvent => at(minute, OWNER_WAIT_OPENED, { id })
    const closed = (minute: number, id: string): OverheadEvent => at(minute, OWNER_WAIT_CLOSED, { id })
    const crossing = waitMinutes(opened(20, 'Q1'), opened(30, 'Q2'), closed(40, 'Q1'), closed(60, 'Q2'))
    const nestedThenApart = waitMinutes(opened(20, 'Q1'), opened(25, 'Q2'), closed(30, 'Q2'), opened(35, 'Q3'), closed(50, 'Q1'), closed(55, 'Q3'), opened(70, 'Q4'), closed(80, 'Q4'))
    const neverClosed = waitMinutes(opened(20, 'Q1'), opened(30, 'Q2'))
    expect([crossing, nestedThenApart, neverClosed]).toEqual([40, 45, 70])
  })

  it('the daily summary sums each part per day and shape', () => {
    const shape = 'implement/construct/S/cheap/auto'
    const days = shapeDays([
      row(1, shape, '2026-12-01T11:00:00.000Z', 1),
      row(2, shape, '2026-12-01T12:00:00.000Z', 2),
      row(3, shape, '2026-12-02T12:00:00.000Z', 4),
      row(4, 'probe/construct/M/cheap/auto', '2026-12-01T12:00:00.000Z', 8),
    ])
    const ms = MINUTE_MS
    expect(days).toEqual([
      { day: '2026-12-01', shape: 'implement/construct/S/cheap/auto', cards: 2, normMs: 30 * ms, workMs: 3 * ms, gatesMs: 6 * ms, reviewMs: 9 * ms, answerMs: 12 * ms, waitMs: 15 * ms, ciMs: 18 * ms, pipelineMs: 60 * ms, totalMs: 63 * ms },
      { day: '2026-12-01', shape: 'probe/construct/M/cheap/auto', cards: 1, normMs: 30 * ms, workMs: 8 * ms, gatesMs: 16 * ms, reviewMs: 24 * ms, answerMs: 32 * ms, waitMs: 40 * ms, ciMs: 48 * ms, pipelineMs: 160 * ms, totalMs: 168 * ms },
      { day: '2026-12-02', shape: 'implement/construct/S/cheap/auto', cards: 1, normMs: 30 * ms, workMs: 4 * ms, gatesMs: 8 * ms, reviewMs: 12 * ms, answerMs: 16 * ms, waitMs: 20 * ms, ciMs: 24 * ms, pipelineMs: 80 * ms, totalMs: 84 * ms },
    ])
  })

  it('the time norm is 15 min for XS, 30 min for S and M, 60 min for L, and null for a shape without a size', () => {
    expect(normMsOf('implement/construct/XS/cheap/auto')).toBe(15 * MINUTE_MS)
    expect(normMsOf('implement/construct/S/cheap/auto')).toBe(30 * MINUTE_MS)
    expect(normMsOf('implement/construct/M/cheap/auto')).toBe(30 * MINUTE_MS)
    expect(normMsOf('implement/construct/L/ladder/auto')).toBe(60 * MINUTE_MS)
    expect(normMsOf('unknown')).toBeNull()
  })
})
