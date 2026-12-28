import type { DatabaseSync } from 'node:sqlite'
import type { CardBodyReads } from '../card/card-body-reads.js'
import type { CardReads } from '../card/card-reads.js'
import type { CardChainPort, CardChainReads } from './pull-request-observation-repository.js'
import { existsSync } from 'node:fs'
import { CARD_BODIES } from '../card/card-bodies.js'
import { cardBodyReadsOf } from '../card/card-body-reads.js'
import { ofCard as prsOfCard } from '../pr/pr-readings.js'
import { cardChainReadsOf } from './pull-request-observation-repository.js'

const HOLDS_BODIES = 'SELECT 1 FROM sqlite_master WHERE type = \'table\' AND name = ?'

export interface CardReadings extends Pick<CardBodyReads, 'currentBodyOf'>, Pick<CardReads, 'lastHeartbeat'> {
  chain: CardChainReads
  pullRequestsOf: (cardId: number) => number[]
}

export interface CardReadingsPort {
  openReadOnly: (busPath: string) => DatabaseSync
  chain: CardChainPort
  cardReads: (db: DatabaseSync) => Pick<CardReads, 'lastHeartbeat'>
}

export type CardReadingsAt = <T>(busPath: string, absent: T, read: (card: CardReadings) => T) => T

function holdsBodies(db: DatabaseSync): boolean {
  return db.prepare(HOLDS_BODIES).get(CARD_BODIES) !== undefined
}

function cardReadingsOf(db: DatabaseSync, port: CardReadingsPort): CardReadings {
  return {
    currentBodyOf: cardBodyReadsOf(db).currentBodyOf,
    lastHeartbeat: cardId => port.cardReads(db).lastHeartbeat(cardId),
    chain: cardChainReadsOf(db, port.chain),
    pullRequestsOf: cardId => prsOfCard(db, cardId).map(row => row.pr),
  }
}

export function cardReadingsAt(port: CardReadingsPort): CardReadingsAt {
  return (busPath, absent, read) => {
    if (!existsSync(busPath))
      return absent
    const db = port.openReadOnly(busPath)
    try {
      return holdsBodies(db) ? read(cardReadingsOf(db, port)) : absent
    }
    finally {
      db.close()
    }
  }
}
