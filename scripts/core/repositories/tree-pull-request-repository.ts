import type { DatabaseSync } from 'node:sqlite'
import type { CardEventReads } from '../card/card-reads.js'
import type { BusContract, BusEventDraft, BusEventRow, BusEventsWhere } from '../ports/bus-contract.js'
import type { AnswerCardReads } from './answer-repository.js'
import type { LaunchWaitAsk } from './launch-repository.js'
import { existsSync } from 'node:fs'
import { parseParkingFile } from '../../../src/card/parking.js'
import { admittedCardRow } from '../card/card-bodies.js'
import { cardReadsOf } from '../card/card-reads.js'
import { CARD_CONTINUED, CARD_STARTED, CARD_STOPPED, CARD_WAITING } from '../events/events.js'
import { answerCardReadsOf } from './answer-repository.js'

const CARD_TURNS = [CARD_STARTED, CARD_CONTINUED, CARD_STOPPED]
const REFUSALS = [CARD_WAITING, CARD_STOPPED]

export interface TreePullRequestPort extends Omit<BusContract, 'events'> {
  events: (db: DatabaseSync, query?: Omit<BusEventsWhere, 'legacy'> & { legacy?: boolean }) => BusEventRow[]
  cardReads: (db: DatabaseSync) => CardEventReads
  allowancesOf: (db: DatabaseSync) => (cardId: number) => string[]
  ownerWait: (db: DatabaseSync, ts: string, actor: string, ask: LaunchWaitAsk) => string
}

export interface TreePullRequestBus extends TreePullRequestPort {
  open: (busPath: string) => DatabaseSync
}

export interface AdmittedCardText {
  admission: number
  text: string
}

export type CardStartRow = Pick<BusEventRow, 'id' | 'dedupe_key'>

export interface TreePullRequestRepository {
  allowancesOf: (cardId: number) => string[]
  closedWaitTextsOf: (cardId: number) => string[]
  admittedCardOf: (cardId: number) => AdmittedCardText | null
  latestStartOf: (cardId: number) => CardStartRow | null
  refusalCodesSince: (cardId: number, start: CardStartRow) => string[]
  latestTurnOf: (cardId: number) => BusEventRow | null
  sessionReads: () => AnswerCardReads
  append: (event: BusEventDraft) => boolean
  ownerWait: (ts: string, actor: string, ask: LaunchWaitAsk) => string
}

export interface TreePullRequests {
  read: <T>(busPath: string, absent: T, use: (repository: TreePullRequestRepository) => T) => T
  write: <T>(busPath: string, use: (repository: TreePullRequestRepository) => T) => T
}

function admittedCardOf(db: DatabaseSync, cardId: number): AdmittedCardText | null {
  const row = admittedCardRow(db, cardId)
  if (row === null || parseParkingFile(`${cardId}.md`, row.text).kind === 'refused')
    return null
  return { admission: row.admission_event_id, text: row.text }
}

export function treePullRequestRepositoryOf(db: DatabaseSync, port: TreePullRequestPort): TreePullRequestRepository {
  return {
    allowancesOf: cardId => port.allowancesOf(db)(cardId),
    closedWaitTextsOf: cardId => cardReadsOf(db, port.cardReads(db)).closedWaitTextsOf(cardId),
    admittedCardOf: cardId => admittedCardOf(db, cardId),
    latestStartOf: cardId => port.latest(db, { card: cardId, types: [CARD_STARTED] }),
    refusalCodesSince: (cardId, start) => port.events(db, { card: cardId, since: start.id, types: REFUSALS, newestFirst: true }).flatMap(row => typeof row.data?.code === 'string' ? [row.data.code] : []),
    latestTurnOf: cardId => port.latest(db, { card: cardId, types: CARD_TURNS }),
    sessionReads: () => answerCardReadsOf(db, port),
    append: event => port.appendEvent(db, event),
    ownerWait: (ts, actor, ask) => port.ownerWait(db, ts, actor, ask),
  }
}

export function treePullRequestsOf(bus: TreePullRequestBus): TreePullRequests {
  const closedAfter = <T>(db: DatabaseSync, use: (repository: TreePullRequestRepository) => T): T => {
    try {
      return use(treePullRequestRepositoryOf(db, bus))
    }
    finally {
      db.close()
    }
  }
  return {
    read: (busPath, absent, use) => existsSync(busPath) ? closedAfter(bus.openReadOnly(busPath), use) : absent,
    write: (busPath, use) => closedAfter(bus.open(busPath), use),
  }
}
