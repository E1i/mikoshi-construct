export interface OverheadSplit {
  workMs: number
  gatesMs: number
  reviewMs: number
  answerMs: number
  waitMs: number
  ciMs: number
  pipelineMs: number
  totalMs: number
}

export type LedgerReading<T> = T | 'UNREAD'

export interface LedgerSession { session: string, role: string, model: LedgerReading<string>, spent: LedgerReading<number> }

export interface LedgerCard extends OverheadSplit {
  card: number
  shape: string
  endedAt: string
  planMs: number | null
  factMs: number
  sessions: readonly LedgerSession[]
}

export interface LedgerEddies { role: string, sessions: number, unread: number, spent: LedgerReading<number> }

export interface Ledger {
  day: string
  through: number
  cards: readonly LedgerCard[]
  eddies: readonly LedgerEddies[]
}
