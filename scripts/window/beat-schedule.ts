export const WINDOW_BEAT_MS = 5 * 60_000

export function scheduledBeat(now: () => number, mark: () => string | null, write: (at: number) => void): () => void {
  let last = Number.NEGATIVE_INFINITY
  let beatenMark: string | null | undefined
  return () => {
    const at = now()
    const seen = mark()
    const scheduled = at - last >= WINDOW_BEAT_MS
    if (!scheduled && seen === beatenMark)
      return
    write(at)
    if (scheduled)
      last = at
    beatenMark = seen
  }
}
