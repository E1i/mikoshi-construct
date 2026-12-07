export const BUSY_TIMEOUT_MS = 30_000
export const DECISION_IN_FORCE = 'in-force'
export const DECISION_ARCHIVED = 'archived'

export interface BusEvent {
  ts: string | null
  type: string
  actor: string | null
  cardId: number | null
  pr: number | null
  head: string | null
  dedupeKey: string
  payload: unknown
  legacy: boolean
}
