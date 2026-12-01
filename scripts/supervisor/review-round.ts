export const UNMEASURED_REVIEW_ROUND_MS = 30 * 60_000

const MINUTE_MS = 60_000

export function minutesSince(since: string, nowMs: number): number {
  return Math.floor((nowMs - Date.parse(since)) / MINUTE_MS)
}

export function reviewRoundMinutes(measured: number | null | undefined): number {
  return measured ?? UNMEASURED_REVIEW_ROUND_MS / MINUTE_MS
}

export function withinReviewRound(leasedAt: string, nowMs: number, measured: number | null | undefined): boolean {
  return minutesSince(leasedAt, nowMs) <= reviewRoundMinutes(measured)
}
