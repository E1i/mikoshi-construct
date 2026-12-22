import type { DatabaseSync } from 'node:sqlite'
import type { BusEventRow, BusEventsQuery } from '../../core/bus-contract.js'
import type { reviewCandidates, settleSource } from '../../supervisor/derive-queues.js'
import { aCardInStates, cardBodiesWhere } from '../../core/card-reads.js'
import { CARD_ADMITTED, CARD_CLOSED, CARD_STARTED, POLICY_DENIED, REVIVE_SOURCE, WITNESS_RECORDED } from '../../core/events.js'
import { A_MAIN_RECORDED, anOpenPrOnTheHead, aPrOfCard, LATEST_MAIN_SHA, openPrsWhere } from '../../core/pr-readings.js'
import { afterTheLastRevive, WITHDRAWN } from '../../core/stored-event.js'
import { MAIN_BRANCH } from '../../ports/identifier-shapes.js'

export type QueuedWitness = ReturnType<typeof reviewCandidates>[number]
export type WitnessSource = ReturnType<typeof settleSource>
type WitnessRequeue = ReturnType<NonNullable<WitnessSource['requeue']>>[number]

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

export interface WitnessReads {
  cardBodyShaOf: (card: string) => string
  anEventWhere: (alias: string, condition: string) => string
  eventsWhere: (alias: string, columns: string, condition: string) => string
  latestEventIdWhere: (alias: string, condition: string) => string
  events: (db: DatabaseSync, query: BusEventsQuery & { head?: string, since?: number }) => BusEventRow[]
  allTasks: (db: DatabaseSync) => HeldTask[]
  rowsAdmitted: (db: DatabaseSync, query: string, admits: AdmitsWitness) => WitnessRow[]
  openWitnesses: (db: DatabaseSync, ts: string, rows: WitnessRow[]) => QueuedWitness[]
}

export interface WitnessParts {
  bus: WitnessReads
  namesWitnesses: AdmitsWitness
}

const WITNESS = 'witness'
const QUEUES_HELD_BY_A_WITNESS: readonly string[] = ['merge', 'close']

const everyRow: AdmitsWitness = () => true

function aWitnessRecordedOnTheCardBody(bus: WitnessReads, card: string, head: string): string {
  return bus.anEventWhere('recorded', `recorded.type = '${WITNESS_RECORDED}' AND recorded.legacy = 0
        AND recorded.card_id = ${card} AND ${head}
        AND json_extract(recorded.payload, '$.cardBody') = ${bus.cardBodyShaOf(card)}`)
}

function candidatesOnNoRecord(bus: WitnessReads): string {
  return openPrsWhere(`pr, card_id, head, ${bus.cardBodyShaOf('prs.card_id')} AS card_body, NULL AS witness_base`, `base = '${MAIN_BRANCH}' AND draft = 0 AND card_id IS NOT NULL AND head IS NOT NULL
    AND ${bus.cardBodyShaOf('prs.card_id')} IS NOT NULL
    AND NOT ${aWitnessRecordedOnTheCardBody(bus, 'prs.card_id', 'recorded.head = prs.head')}`)
}

function candidatesOnMain(bus: WitnessReads): string {
  const sinceTheRevive = (alias: string): string => afterTheLastRevive({ admitted: CARD_ADMITTED, reviveSource: REVIVE_SOURCE }, `${alias}.id`, 'body.card_id', bus.latestEventIdWhere)
  return cardBodiesWhere(`NULL AS pr, body.card_id, ${LATEST_MAIN_SHA} AS head, ${bus.cardBodyShaOf('body.card_id')} AS card_body, NULL AS witness_base, body.text`, `${A_MAIN_RECORDED}
    AND ${bus.cardBodyShaOf('body.card_id')} IS NOT NULL
    AND ${bus.anEventWhere('started', `started.type = '${CARD_STARTED}' AND started.legacy = 0 AND started.card_id = body.card_id AND ${sinceTheRevive('started')}`)}
    AND NOT ${aPrOfCard('body.card_id')}
    AND NOT ${aCardInStates('body.card_id', ['closed', 'dropped', 'merged'])}
    AND NOT ${bus.anEventWhere('closed', `closed.type = '${CARD_CLOSED}' AND closed.card_id = body.card_id AND ${sinceTheRevive('closed')}`)}
    AND NOT ${aWitnessRecordedOnTheCardBody(bus, 'body.card_id', `recorded.pr IS NULL AND ${sinceTheRevive('recorded')}`)}`)
}

function latestWitnessDenial(bus: WitnessReads): string {
  return bus.latestEventIdWhere('latest', `latest.type = '${POLICY_DENIED}' AND latest.legacy = 0 AND latest.card_id = denied.card_id AND latest.head = denied.head
    AND json_extract(latest.payload, '$.reason') = '${WITNESS}'`)
}

function candidatesOnADeniedBase(bus: WitnessReads): string {
  return bus.eventsWhere('denied', `denied.pr, denied.card_id, denied.head, ${bus.cardBodyShaOf('denied.card_id')} AS card_body, json_extract(denied.payload, '$.base') AS witness_base`, `denied.type = '${POLICY_DENIED}' AND denied.legacy = 0 AND denied.pr IS NOT NULL AND denied.card_id IS NOT NULL AND denied.head IS NOT NULL
    AND json_extract(denied.payload, '$.reason') = '${WITNESS}' AND json_type(denied.payload, '$.base') = 'text'
    AND denied.id = ${latestWitnessDenial(bus)}
    AND ${bus.cardBodyShaOf('denied.card_id')} IS NOT NULL
    AND NOT ${aWitnessRecordedOnTheCardBody(bus, 'denied.card_id', `recorded.head = denied.head AND json_extract(recorded.payload, '$.base') = json_extract(denied.payload, '$.base')`)}`)
}

function latestWitnessDenialOf(bus: WitnessReads, db: DatabaseSync, task: HeldTask): BusEventRow | undefined {
  return bus.events(db, { types: [POLICY_DENIED], card: task.card_id, head: task.head!, newestFirst: true })
    .find(denied => denied.data?.reason === WITNESS && denied.data.command === task.queue)
}

function greenOnTheDeniedBase(bus: WitnessReads, db: DatabaseSync, task: HeldTask, denied: BusEventRow): boolean {
  const base = denied.data?.base
  return base !== undefined && base !== null && bus.events(db, { types: [WITNESS_RECORDED], card: task.card_id, head: task.head!, since: task.event_id })
    .some(green => green.data?.verdict === 'green' && green.data.base === base)
}

function aWitnessNowGreen(bus: WitnessReads, db: DatabaseSync, task: HeldTask): boolean {
  const denied = latestWitnessDenialOf(bus, db, task)
  return denied !== undefined && greenOnTheDeniedBase(bus, db, task, denied)
}

function byTaskKey(a: HeldTask, b: HeldTask): number {
  return a.task_key < b.task_key ? -1 : a.task_key > b.task_key ? 1 : 0
}

function withdrawnOnAWitnessNowGreen(bus: WitnessReads, db: DatabaseSync): WitnessRequeue[] {
  return bus.allTasks(db)
    .filter(task => QUEUES_HELD_BY_A_WITNESS.includes(task.queue) && task.state === WITHDRAWN && task.head !== null
      && aWitnessNowGreen(bus, db, task) && (task.queue === 'close' || anOpenPrOnTheHead(db, task.pr, task.head)))
    .sort(byTaskKey)
    .map(task => ({ task_key: task.task_key, queue: task.queue as WitnessRequeue['queue'], card_id: task.card_id, pr: task.pr, head: task.head, failure: task.event_id }))
}

export function witnessCandidates(db: DatabaseSync, ts: string, { bus, namesWitnesses }: WitnessParts): QueuedWitness[] {
  return bus.openWitnesses(db, ts, [...bus.rowsAdmitted(db, candidatesOnNoRecord(bus), everyRow), ...bus.rowsAdmitted(db, candidatesOnADeniedBase(bus), everyRow), ...bus.rowsAdmitted(db, candidatesOnMain(bus), namesWitnesses)])
}

export function witnessSource({ bus }: WitnessParts): WitnessSource {
  return { queue: 'witness', requeue: db => withdrawnOnAWitnessNowGreen(bus, db) }
}
