import type { DatabaseSync } from 'node:sqlite'
import type { BusEventRow, BusEventsQuery, BusQueuedTask } from '../ports/bus-contract.js'
import { MAIN_BRANCH } from '../../ports/identifier-shapes.js'
import { aCardInStates, cardBodiesWhere } from '../card/card-reads.js'
import { CARD_ADMITTED, CARD_CLOSED, CARD_STARTED, POLICY_DENIED, REVIVE_SOURCE, WITNESS_RECORDED } from '../events/events.js'
import { afterTheLastRevive } from '../events/stored-event.js'
import { A_MAIN_RECORDED, anOpenPrOnTheHead, aPrOfCard, LATEST_MAIN_SHA, openPrsWhere } from '../pr/pr-readings.js'

export interface WitnessRow {
  pr: number | null
  card_id: number
  head: string | null
  text?: unknown
}

export type AdmitsWitness = (row: WitnessRow) => boolean

export interface HeldTask {
  task_key: string
  queue: string
  card_id: number
  pr: number | null
  head: string | null
  state: string
  event_id: number
}

export type WitnessEventsQuery = BusEventsQuery & { head?: string, since?: number, mentions?: string }

export interface WitnessReads {
  cardBodyShaOf: (card: string) => string
  anEventWhere: (alias: string, condition: string) => string
  eventsWhere: (alias: string, columns: string, condition: string) => string
  latestEventIdWhere: (alias: string, condition: string) => string
  events: (db: DatabaseSync, query: WitnessEventsQuery) => BusEventRow[]
  allTasks: (db: DatabaseSync) => HeldTask[]
  rowsAdmitted: (db: DatabaseSync, query: string, admits: AdmitsWitness) => WitnessRow[]
  openWitnesses: (db: DatabaseSync, ts: string, rows: WitnessRow[]) => BusQueuedTask[]
}

export interface WitnessRepository {
  candidatesOnNoRecord: () => WitnessRow[]
  candidatesOnADeniedBase: () => WitnessRow[]
  candidatesOnMain: (admits: AdmitsWitness) => WitnessRow[]
  openWitnesses: (ts: string, rows: WitnessRow[]) => BusQueuedTask[]
  allTasks: () => HeldTask[]
  events: (query: WitnessEventsQuery) => BusEventRow[]
  anOpenPrOnTheHead: (pr: number | null, head: string | null) => boolean
}

const WITNESS = 'witness'

const everyRow: AdmitsWitness = () => true

function aWitnessRecordedOnTheCardBody(port: WitnessReads, card: string, head: string): string {
  return port.anEventWhere('recorded', `recorded.type = '${WITNESS_RECORDED}' AND recorded.legacy = 0
        AND recorded.card_id = ${card} AND ${head}
        AND json_extract(recorded.payload, '$.cardBody') = ${port.cardBodyShaOf(card)}`)
}

function onNoRecord(port: WitnessReads): string {
  return openPrsWhere(`pr, card_id, head, ${port.cardBodyShaOf('prs.card_id')} AS card_body, NULL AS witness_base`, `base = '${MAIN_BRANCH}' AND draft = 0 AND card_id IS NOT NULL AND head IS NOT NULL
    AND ${port.cardBodyShaOf('prs.card_id')} IS NOT NULL
    AND NOT ${aWitnessRecordedOnTheCardBody(port, 'prs.card_id', 'recorded.head = prs.head')}`)
}

function onMain(port: WitnessReads): string {
  const sinceTheRevive = (alias: string): string => afterTheLastRevive({ admitted: CARD_ADMITTED, reviveSource: REVIVE_SOURCE }, `${alias}.id`, 'body.card_id', port.latestEventIdWhere)
  return cardBodiesWhere(`NULL AS pr, body.card_id, ${LATEST_MAIN_SHA} AS head, ${port.cardBodyShaOf('body.card_id')} AS card_body, NULL AS witness_base, body.text`, `${A_MAIN_RECORDED}
    AND ${port.cardBodyShaOf('body.card_id')} IS NOT NULL
    AND ${port.anEventWhere('started', `started.type = '${CARD_STARTED}' AND started.legacy = 0 AND started.card_id = body.card_id AND ${sinceTheRevive('started')}`)}
    AND NOT ${aPrOfCard('body.card_id')}
    AND NOT ${aCardInStates('body.card_id', ['closed', 'dropped', 'merged'])}
    AND NOT ${port.anEventWhere('closed', `closed.type = '${CARD_CLOSED}' AND closed.card_id = body.card_id AND ${sinceTheRevive('closed')}`)}
    AND NOT ${aWitnessRecordedOnTheCardBody(port, 'body.card_id', `recorded.pr IS NULL AND ${sinceTheRevive('recorded')}`)}`)
}

function latestWitnessDenial(port: WitnessReads): string {
  return port.latestEventIdWhere('latest', `latest.type = '${POLICY_DENIED}' AND latest.legacy = 0 AND latest.card_id = denied.card_id AND latest.head = denied.head
    AND json_extract(latest.payload, '$.reason') = '${WITNESS}'`)
}

function onADeniedBase(port: WitnessReads): string {
  return port.eventsWhere('denied', `denied.pr, denied.card_id, denied.head, ${port.cardBodyShaOf('denied.card_id')} AS card_body, json_extract(denied.payload, '$.base') AS witness_base`, `denied.type = '${POLICY_DENIED}' AND denied.legacy = 0 AND denied.pr IS NOT NULL AND denied.card_id IS NOT NULL AND denied.head IS NOT NULL
    AND json_extract(denied.payload, '$.reason') = '${WITNESS}' AND json_type(denied.payload, '$.base') = 'text'
    AND denied.id = ${latestWitnessDenial(port)}
    AND ${port.cardBodyShaOf('denied.card_id')} IS NOT NULL
    AND NOT ${aWitnessRecordedOnTheCardBody(port, 'denied.card_id', `recorded.head = denied.head AND json_extract(recorded.payload, '$.base') = json_extract(denied.payload, '$.base')`)}`)
}

export function witnessRepositoryOf(db: DatabaseSync, port: WitnessReads): WitnessRepository {
  return {
    candidatesOnNoRecord: () => port.rowsAdmitted(db, onNoRecord(port), everyRow),
    candidatesOnADeniedBase: () => port.rowsAdmitted(db, onADeniedBase(port), everyRow),
    candidatesOnMain: admits => port.rowsAdmitted(db, onMain(port), admits),
    openWitnesses: (ts, rows) => port.openWitnesses(db, ts, rows),
    allTasks: () => port.allTasks(db),
    events: query => port.events(db, query),
    anOpenPrOnTheHead: (pr, head) => anOpenPrOnTheHead(db, pr, head),
  }
}
