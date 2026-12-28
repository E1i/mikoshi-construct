import type { CardEvent } from '../../../src/card/grammar.js'
import type { CardDependent } from '../card/card-reads.js'
import type { BusEventDraft, BusLease } from '../ports/bus-contract.js'
import type { Question } from '../ports/question.js'

export interface RoundLimitAsk {
  need: 'decision'
  question: Question
  card: number
  pr: number
  lift: { on: ('decision' | 'amend' | 'pr-merged')[] }
}
export interface OpenCardPr {
  pr: number
  cardId: number
}

export interface DroppedCardPr extends OpenCardPr {
  dropped: number
}

export interface CardPlan {
  plan: string
  state: string
}

interface Appends {
  append: (event: BusEventDraft) => boolean
}

export interface ClosingRecords extends Appends {
  openPrsOfDroppedCards: () => DroppedCardPr[]
  mergeLeased: (pr: number) => boolean
  anyRecorded: (keys: readonly string[]) => boolean
  closedKey: (pr: number) => string
}

export interface ReopeningRecords extends Appends {
  cardStateOf: (cardId: number) => string | null
}

export interface RerunRecords extends Appends {
  headObservedAt: (pr: number, head: string) => string | null
  recordedAt: (key: string) => string | null
}

export interface RecutRecords extends ClosingRecords {
  inTransaction: <T>(work: () => T) => T
  admittedText: (cardId: number) => string | null
  isAdmittedText: (cardId: number, textSha: string) => boolean
  queuedDependentsOf: (cardId: number) => CardDependent[]
  latestPrInTheBus: () => number
  planOfCard: (cardId: number) => CardPlan | null
  appendCardEvent: (actor: string, event: CardEvent) => boolean
  openOwnerWait: (closedWaits: readonly string[], ts: string, actor: string, ask: RoundLimitAsk) => string
}

export interface VerdictRecords<Q extends string> {
  assertHeld: (lease: BusLease<Q>) => void
  authorSessions: (cardId: number) => Set<string>
}
