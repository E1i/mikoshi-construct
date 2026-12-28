import { BACKFILL_SOURCE } from '../../ports/identifier-shapes.js'

export { BACKFILL_SOURCE }

export function isBackfill(payload: Record<string, unknown>): boolean {
  return payload.source === BACKFILL_SOURCE
}
