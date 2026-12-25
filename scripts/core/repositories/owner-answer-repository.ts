import type { DatabaseSync } from 'node:sqlite'
import type { CardBus, OwnerWaitRow } from '../card-reads.js'
import type { InboxPrReadings, MergedAt, OwnerInboxBus } from '../inbox.js'
import type { AskedOwnerMove } from '../owner-commands.js'
import { OWNER_WAIT_OPENED } from '../events.js'
import { askedOwnerMoveOf } from '../owner-commands.js'
import { OPEN_WAIT } from '../stored-event.js'

export type OwnerAnswerCards = OwnerInboxBus & Pick<CardBus, 'ownerWaitOf' | 'openWaitsOfCard'>

export interface OwnerAnswerPort {
  cardBusOf: (db: DatabaseSync) => OwnerAnswerCards
  prs: InboxPrReadings
}

export interface OwnerAnswerRepository {
  openWaitOf: (id: string) => OwnerWaitRow | null
  openWaitsOfCard: (cardId: number) => OwnerWaitRow[]
  askedMoveOf: (waitId: string) => AskedOwnerMove | null
  inbox: () => OwnerInboxBus
  mergedAt: MergedAt
}

function openWaitOf(cards: OwnerAnswerCards, id: string): OwnerWaitRow | null {
  const wait = cards.ownerWaitOf(id)
  return wait?.state === OPEN_WAIT ? wait : null
}

function askedMoveOf(cards: OwnerAnswerCards, waitId: string): AskedOwnerMove | null {
  const [opened] = cards.events({ types: [OWNER_WAIT_OPENED], keys: [`${OWNER_WAIT_OPENED}:${waitId}`] })
  const asked = opened?.data?.command
  return askedOwnerMoveOf(typeof asked === 'string' ? asked : null)
}

export function ownerAnswerRepositoryOf(db: DatabaseSync, { cardBusOf, prs }: OwnerAnswerPort): OwnerAnswerRepository {
  const cards = cardBusOf(db)
  return {
    openWaitOf: id => openWaitOf(cards, id),
    openWaitsOfCard: cardId => cards.openWaitsOfCard(cardId),
    askedMoveOf: waitId => askedMoveOf(cards, waitId),
    inbox: () => cards,
    mergedAt: cardId => prs.mergedAt(db, cardId),
  }
}
