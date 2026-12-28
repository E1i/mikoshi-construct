import type { DatabaseSync } from 'node:sqlite'
import type { CardBus, OwnerWaitRow } from '../card/card-reads.js'
import type { InboxPrReadings, MergedAt, OwnerInboxBus } from '../decisions/inbox.js'
import { OPEN_WAIT } from '../events/stored-event.js'

export type OwnerAnswerCards = OwnerInboxBus & Pick<CardBus, 'ownerWaitOf' | 'openWaitsOfCard'>

export interface OwnerAnswerPort {
  cardBusOf: (db: DatabaseSync) => OwnerAnswerCards
  prs: InboxPrReadings
}

export interface OwnerAnswerRepository {
  openWaitOf: (id: string) => OwnerWaitRow | null
  openWaitsOfCard: (cardId: number) => OwnerWaitRow[]
  inbox: () => OwnerInboxBus
  mergedAt: MergedAt
}

function openWaitOf(cards: OwnerAnswerCards, id: string): OwnerWaitRow | null {
  const wait = cards.ownerWaitOf(id)
  return wait?.state === OPEN_WAIT ? wait : null
}

export function ownerAnswerRepositoryOf(db: DatabaseSync, { cardBusOf, prs }: OwnerAnswerPort): OwnerAnswerRepository {
  const cards = cardBusOf(db)
  return {
    openWaitOf: id => openWaitOf(cards, id),
    openWaitsOfCard: cardId => cards.openWaitsOfCard(cardId),
    inbox: () => cards,
    mergedAt: cardId => prs.mergedAt(db, cardId),
  }
}
