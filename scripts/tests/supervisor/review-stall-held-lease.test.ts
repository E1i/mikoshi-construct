import { describe, expect, it } from 'vitest'
import { minutesSince, reviewRoundMinutes, UNMEASURED_REVIEW_ROUND_MS, withinReviewRound } from '../../supervisor/review-round.js'

const LEASED_AT = '2026-12-01T08:00:00.000Z'
const MINUTE_MS = 60_000
const ROUND_MINUTES = 15
const REVIEW_STALL_LINE_MINUTES = 8
const unmeasuredRound = UNMEASURED_REVIEW_ROUND_MS / MINUTE_MS

function at(minutes: number): number {
  return Date.parse(LEASED_AT) + minutes * MINUTE_MS
}

describe('a held review lease and its round time', () => {
  it('a held review lease within its round time does not stall', () => {
    expect(withinReviewRound(LEASED_AT, at(REVIEW_STALL_LINE_MINUTES + 2), ROUND_MINUTES)).toBe(true)
    expect(withinReviewRound(LEASED_AT, at(ROUND_MINUTES), ROUND_MINUTES)).toBe(true)
  })

  it('a held review lease past its round time stalls as before', () => {
    expect(withinReviewRound(LEASED_AT, at(ROUND_MINUTES + 1), ROUND_MINUTES)).toBe(false)
  })

  it('a review with no measured round time waits for the unmeasured round time', () => {
    expect(reviewRoundMinutes(null)).toBe(unmeasuredRound)
    expect(reviewRoundMinutes(undefined)).toBe(unmeasuredRound)
    expect(withinReviewRound(LEASED_AT, at(unmeasuredRound), null)).toBe(true)
    expect(withinReviewRound(LEASED_AT, at(unmeasuredRound + 1), undefined)).toBe(false)
  })

  it('counts whole minutes since the lease', () => {
    expect(minutesSince(LEASED_AT, at(3) + 59_999)).toBe(3)
  })
})
