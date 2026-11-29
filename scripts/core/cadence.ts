export const TICK_MS = 60_000
export const WAKE_GAP_MS = 3 * TICK_MS
export const CHECK_MS = 5_000
export const SILENT_MS = 20 * 60_000

export function beatsLive(ts: string, nowMs: number): boolean {
  return nowMs - Date.parse(ts) <= SILENT_MS
}
