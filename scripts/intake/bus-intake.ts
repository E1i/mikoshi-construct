import type { DatabaseSync } from 'node:sqlite'
import type { PastCard } from '../../src/card/complexity.js'
import type { CardEvent } from '../../src/card/grammar.js'
import type { CardAdmissionsPort, CardEventPort, EverAdmitted, RecordedIntake } from '../../src/commands/intake/index.js'
import type { CardsOfTheBus } from '../../src/commands/intake/numbers.js'
import type { BusContract, BusInTransaction, BusOpenOwnerWait, BusWaitLift } from '../core/bus-contract.js'
import type { CardReads } from '../core/card-reads.js'
import type { CreatesOwnerRefusal, ModuleDeclaration } from '../core/declarations.js'
import type { EventType, PayloadKey } from '../core/events.js'
import { existsSync } from 'node:fs'
import { pastCardOf } from '../../src/card/complexity.js'
import { parseParkingFile } from '../../src/card/parking.js'
import { textSha } from '../../src/card/text-sha.js'
import { PLAN_FIELD } from '../../src/commands/intake/check.js'
import { archivePathOf } from '../core/bus-path.js'
import { intakeChoicesQuestion } from '../core/bus-questions.js'
import { admittedBodyText, appendCardEvent, laid } from '../core/card-bodies.js'
import { OWNER_ANSWER_START } from '../core/consumer-commands.js'
import { createsOwnerRefusals, MODULE_FILES, MODULES_KIND, readDeclarations } from '../core/declarations.js'
import { CARD_ADMITTED, CARD_CLOSED, CARD_MOVED, CARD_PLANNED, CARD_UNPLANNED, NUMBERS_FOREIGN, OWNER_WAIT_OPENED, PLAN_CLOSED, PLAN_OPENED } from '../core/events.js'
import { DECLARATION_SUFFIX, DECLARATIONS_FOLDER } from '../core/generated-files.js'
import { OWNER } from '../core/inbox.js'
import { pnpmCommand } from '../core/owner-commands.js'
import { createdPaths, withinTouches } from '../policy/touch-scope.js'
import { withWitnessRecords, witnessRecordsOf } from '../quality/witness-records.js'
import { INTAKE_ACTOR_PREFIX } from './admissions.js'
import { admittedWithClosure, repositoryAt, RepositoryIndex } from './card-closure.js'

export type { AnswerScope, CardClosure } from './card-closure.js'
export { pathsOutsideTheClosure, recordedClosureOf } from './card-closure.js'

const SESSION_BY_HAND = 'by-hand'
export const RELEASE_FLAG = '--release'
export const OPEN_A_RELEASE = pnpmCommand('bus:request', 'plan --op open')

const HELD_WITHOUT_STATE = 'held'
const ARCHIVED_WITHOUT_STATE = 'archived'
const ARCHIVED_CARD_STATES = 'SELECT card_id, state FROM archived_cards'
const FILE_OF_THE_BUS = `SELECT file FROM pragma_database_list WHERE name = 'main'`

export interface IntakeSlice<K extends string> {
  id: number
  ts: string | null
  card: number | null
  pr: number | null
  fields: { readonly [P in K]?: unknown }
}

export interface IntakeSlices {
  where: (filter: { card?: number | 'any', pr?: 'any', actor?: string, legacy?: boolean }) => IntakeSlices
  slice: <T extends EventType, K extends PayloadKey<T>>(type: T, fields: readonly K[], take?: 'all' | 'last') => IntakeSlice<K>[]
}

export interface IntakeBus extends BusContract {
  inTransaction: <T>(db: DatabaseSync, work: () => T) => T
  slicesOf: (db: DatabaseSync) => IntakeSlices
}

type SliceBus = Pick<IntakeBus, 'slicesOf'>

const ADMISSION_FIELDS = ['card', 'bodySha', 'confirmation', 'source', 'corrections'] as const

type AdmissionSlice = IntakeSlice<typeof ADMISSION_FIELDS[number]>

export interface IntakeAdmission extends RecordedIntake {
  task: string
  corrections: unknown
  event: number
}

function admissionOf({ id, ts, card, fields }: AdmissionSlice): IntakeAdmission | null {
  if (typeof fields.card !== 'string' || fields.bodySha === undefined)
    return null
  return { task: String(card), card: fields.card, bodySha: fields.bodySha, ts, confirmation: fields.confirmation, source: fields.source, corrections: fields.corrections, event: id }
}

export function intakeAdmissions(bus: SliceBus, db: DatabaseSync): IntakeAdmission[] {
  return bus.slicesOf(db).where({ card: 'any', actor: INTAKE_ACTOR_PREFIX }).slice(CARD_ADMITTED, ADMISSION_FIELDS).flatMap(slice => admissionOf(slice) ?? [])
}

function hasAnAdmission(bus: SliceBus, db: DatabaseSync, cardId: number): boolean {
  return bus.slicesOf(db).where({ card: cardId, legacy: true }).slice(CARD_ADMITTED, [], 'last').length > 0
}

function foreignNumbers(bus: SliceBus, db: DatabaseSync): Set<number> {
  const listed = bus.slicesOf(db).slice(NUMBERS_FOREIGN, ['ids']).flatMap(slice => Array.isArray(slice.fields.ids) ? slice.fields.ids as number[] : [])
  return new Set(listed)
}

export function busIntakeAdmissions(bus: IntakeBus, busPath: string): IntakeAdmission[] {
  if (!existsSync(busPath))
    return []
  const db = bus.openReadOnly(busPath)
  try {
    return intakeAdmissions(bus, db)
  }
  finally {
    db.close()
  }
}

function latestAdmissions(bus: IntakeBus, db: DatabaseSync, archived: (card: number) => string | null): Map<number, EverAdmitted> {
  return new Map(bus.events(db, { types: [CARD_ADMITTED] }).flatMap(({ card_id: id, data }) => {
    const { card, text } = data ?? {}
    return id !== null && typeof card === 'string' && typeof text === 'string' && data?.textSha === textSha(text) ? [[id, { id, card, text, archived: archived(id) }]] : []
  }))
}

function withTheArchive<T>(bus: IntakeBus, db: DatabaseSync, none: T, read: (archive: DatabaseSync, states: ReadonlyMap<number, string>) => T): T {
  const { file: busFile } = db.prepare(FILE_OF_THE_BUS).get() as { file: string }
  const file = archivePathOf(busFile)
  if (busFile === '' || !existsSync(file))
    return none
  const archive = bus.openReadOnly(file)
  try {
    const states = new Map((archive.prepare(ARCHIVED_CARD_STATES).all() as { card_id: number, state: string }[]).map(row => [Number(row.card_id), row.state]))
    return read(archive, states)
  }
  finally {
    archive.close()
  }
}

function archivedAdmissions(bus: IntakeBus, db: DatabaseSync): Map<number, EverAdmitted> {
  return withTheArchive(bus, db, new Map(), (archive, states) => latestAdmissions(bus, archive, card => states.get(card) ?? ARCHIVED_WITHOUT_STATE))
}

function archivedCardIds(bus: IntakeBus, db: DatabaseSync): number[] {
  return withTheArchive(bus, db, [], (_, states) => [...states.keys()])
}

export function busCardAdmissions(bus: IntakeBus, db: DatabaseSync): CardAdmissionsPort {
  const lookup = (cardId: number): RecordedIntake | null => {
    const admission = intakeAdmissions(bus, db).filter(entry => entry.task === String(cardId)).at(-1)
    if (admission === undefined)
      return null
    const text = admittedBodyText(bus, db, cardId)
    return withWitnessRecords(text === null ? admission : { ...admission, text }, witnessRecordsOf(query => bus.events(db, query), cardId))
  }
  const everAdmitted = (): EverAdmitted[] => [...new Map([...archivedAdmissions(bus, db), ...latestAdmissions(bus, db, () => null)]).values()]
  return Object.assign(lookup, { everAdmitted, archivedCards: () => archivedCardIds(bus, db) })
}

function planOpenedBefore(bus: SliceBus, db: DatabaseSync, release: string): boolean {
  return bus.slicesOf(db).slice(PLAN_OPENED, ['id']).some(opened => opened.fields.id === release)
}

function planClosedBefore(bus: SliceBus, db: DatabaseSync, release: string): boolean {
  return bus.slicesOf(db).slice(PLAN_CLOSED, ['plan']).some(closed => closed.fields.plan === release)
}

interface AdmittedPlan { id: string, title: string, goal: string, file: string }

function admittedPlan(value: unknown): AdmittedPlan | null {
  const plan = value as Partial<Record<keyof AdmittedPlan, unknown>> | null
  const fields = [plan?.id, plan?.title, plan?.goal, plan?.file]
  return fields.every(field => typeof field === 'string' && field !== '') ? plan as AdmittedPlan : null
}

export function isOpenRelease(bus: SliceBus, db: DatabaseSync, release: string): boolean {
  return planOpenedBefore(bus, db, release) && !planClosedBefore(bus, db, release)
}

function plannedRelease(bus: SliceBus, db: DatabaseSync, cardId: number): unknown {
  const ofCard = bus.slicesOf(db).where({ card: cardId })
  const planned = ofCard.slice(CARD_PLANNED, ['release'], 'last')[0]
  const unplanned = ofCard.slice(CARD_UNPLANNED, [], 'last')[0]
  return planned !== undefined && planned.id > (unplanned?.id ?? 0) ? planned.fields.release ?? null : null
}

function releaseInBody(event: CardEvent): string | null {
  const { text } = event.payload
  if (typeof text !== 'string')
    return null
  const parsed = parseParkingFile(`${event.cardId}.md`, text)
  return parsed.kind === 'parked' ? parsed.parked.release : null
}

function releaseToEnter(bus: SliceBus, db: DatabaseSync, event: CardEvent, flagged: string | undefined, planned: string | undefined): string | undefined {
  const named = releaseInBody(event)
  if (named === null)
    return flagged ?? planned
  if (flagged !== undefined && flagged !== named)
    throw new Error(`Refused: #${event.cardId} names release ${named} in its body and ${RELEASE_FLAG} names ${flagged}; keep one of them. Nothing was admitted.`)
  if (plannedRelease(bus, db, event.cardId) === named)
    return undefined
  if (!isOpenRelease(bus, db, named))
    throw new Error(`Refused: #${event.cardId} names release ${named} in its body, and that is no open release in the bus; open it with ${OPEN_A_RELEASE} first, or take the line out. Nothing was admitted.`)
  return named
}

function registerPlan(bus: IntakeBus, db: DatabaseSync, event: CardEvent, release: string | undefined): void {
  if (event.type !== CARD_ADMITTED)
    return
  const plan = admittedPlan(event.payload[PLAN_FIELD])
  const recorded = { ts: event.ts, actor: OWNER, pr: null, head: null, legacy: false }
  if (plan !== null && !planOpenedBefore(bus, db, plan.id))
    bus.appendEvent(db, { ...recorded, type: PLAN_OPENED, cardId: null, dedupeKey: `${PLAN_OPENED}:intake:${plan.id}`, payload: { id: plan.id, title: plan.title, goal: plan.goal, plan_file: plan.file } })
  const into = releaseToEnter(bus, db, event, release, plan?.id)
  if (into !== undefined)
    bus.appendEvent(db, { ...recorded, type: CARD_PLANNED, cardId: event.cardId, dedupeKey: `${CARD_PLANNED}:${event.dedupeKey}:${into}`, payload: { release: into, card: event.cardId } })
}

function needsAnAdmission(event: CardEvent): boolean {
  return event.type === CARD_MOVED
}

function whatLetsItPass(refusal: CreatesOwnerRefusal): string {
  const add = refusal.add.length === 0 ? '' : `; add ${refusal.add.join(', ')} to touches`
  if (refusal.owner !== null)
    return `${refusal.path} belongs to module ${refusal.owner}${add}`
  if (refusal.modules.length === 0)
    return `${refusal.path} resolves to no module and no module declares a folder near it; widen a ${DECLARATIONS_FOLDER}/${MODULES_KIND}/<module>${DECLARATION_SUFFIX} to cover it and add that file and ${MODULE_FILES} to touches`
  return `${refusal.path} resolves to no module; widen ${refusal.modules.join(' or ')} to cover it${add}`
}

export function createsOwnerRefusalOf(modules: readonly ModuleDeclaration[], event: CardEvent): string | null {
  const { text } = event.payload
  if (event.type !== CARD_ADMITTED || typeof text !== 'string' || modules.length === 0)
    return null
  const parsed = parseParkingFile(`${event.cardId}.md`, text)
  if (parsed.kind === 'refused')
    return null
  const { touches } = parsed.parked.task
  const refusals = createsOwnerRefusals(modules, createdPaths(parsed.parked.creates), file => withinTouches(file, touches))
  if (refusals.length === 0)
    return null
  return `Refused: #${event.cardId} creates a file whose owner module its touches do not reach: ${refusals.map(whatLetsItPass).join('; ')}. Nothing was admitted.`
}

function declaredModules(root: string | undefined): readonly ModuleDeclaration[] {
  return root === undefined ? [] : readDeclarations(root).modules
}

export function busCardEvents(bus: IntakeBus, db: DatabaseSync, session: string = SESSION_BY_HAND, release?: string, declarationsRoot?: string): CardEventPort {
  const actor = `${INTAKE_ACTOR_PREFIX}${session}`
  const modules = (): readonly ModuleDeclaration[] => declaredModules(declarationsRoot)
  let index: RepositoryIndex | undefined
  const repository = (root: string) => (): RepositoryIndex => {
    index ??= new RepositoryIndex(repositoryAt(root))
    return index
  }
  const withClosure = (event: CardEvent): CardEvent => declarationsRoot === undefined ? event : admittedWithClosure(event, repository(declarationsRoot))
  const refuseUnowned = (events: readonly CardEvent[], declared: readonly ModuleDeclaration[]): void => {
    for (const event of events) {
      const unowned = createsOwnerRefusalOf(declared, event)
      if (unowned !== null)
        throw new Error(unowned)
    }
  }
  const record = (event: CardEvent): void => {
    if (needsAnAdmission(event) && !hasAnAdmission(bus, db, event.cardId))
      throw new Error(`Refused: #${event.cardId} has no card.admitted in the bus, so the bus cannot hold its move; admit it first. Nothing was moved.`)
    appendCardEvent(bus, db, actor, laid(db, withClosure(event)))
    registerPlan(bus, db, event, release)
  }
  const recordAll = (events: readonly CardEvent[]): void => {
    if (events.some(event => event.type === CARD_ADMITTED))
      refuseUnowned(events, modules())
    bus.inTransaction(db, () => events.forEach(record))
  }
  return Object.assign((event: CardEvent) => recordAll([event]), { allOrNothing: recordAll })
}

export interface ChoiceWaitSlices {
  where: (filter: { actor?: string }) => ChoiceWaitSlices
  slice: <T extends EventType, K extends PayloadKey<T>>(type: T, fields: readonly K[]) => { fields: { readonly [P in K]?: unknown } }[]
}

export interface ChoiceWaitBus {
  slicesOf: (db: DatabaseSync) => ChoiceWaitSlices
  inTransaction: BusInTransaction
  openOwnerWait: BusOpenOwnerWait
  ownerAnswerLift: BusWaitLift
}

export function openChoicesWait(bus: ChoiceWaitBus, db: DatabaseSync, text: string, at: Date, session: string = SESSION_BY_HAND): string {
  return bus.inTransaction(db, () => {
    const asked = bus.slicesOf(db).where({ actor: INTAKE_ACTOR_PREFIX }).slice(OWNER_WAIT_OPENED, ['id', 'text']).find(opened => opened.fields.text === text)
    return typeof asked?.fields.id === 'string' ? asked.fields.id : bus.openOwnerWait(db, at.toISOString(), `${INTAKE_ACTOR_PREFIX}${session}`, { need: 'decision', question: intakeChoicesQuestion(text), command: OWNER_ANSWER_START, lift: bus.ownerAnswerLift })
  })
}

export interface HeldCardReads extends SliceBus {
  cards: Pick<CardReads, 'cardsWithTheirLines'>
  cardIdsInEvents: () => readonly number[]
}

function heldCardStates(reads: HeldCardReads): Map<string, string> {
  const held = new Map<string, string>()
  for (const card of reads.cards.cardsWithTheirLines()) {
    if (card.state !== null)
      held.set(String(card.id), card.state)
  }
  for (const card of reads.cardIdsInEvents()) {
    if (!held.has(String(card)))
      held.set(String(card), HELD_WITHOUT_STATE)
  }
  return held
}

export function busHeldCards(db: DatabaseSync, reads: HeldCardReads): CardsOfTheBus {
  const held = heldCardStates(reads)
  const foreign = foreignNumbers(reads, db)
  return foreign.size === 0 ? held : Object.assign(held, { foreign })
}

export function busCardHistory(bus: SliceBus, db: DatabaseSync): PastCard[] {
  return bus.slicesOf(db).slice(CARD_CLOSED, ['calibration']).flatMap((slice) => {
    const past = pastCardOf(slice.fields.calibration)
    return past === null ? [] : [past]
  })
}
