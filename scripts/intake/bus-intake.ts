import type { PastCard } from '../../src/card/complexity.js'
import type { CardEvent } from '../../src/card/grammar.js'
import type { CardAdmissionsPort, CardEventPort, EverAdmitted, RecordedIntake } from '../../src/commands/intake/index.js'
import type { CardsOfTheBus } from '../../src/commands/intake/numbers.js'
import type { CardReads } from '../core/card/card-reads.js'
import type { CreatesOwnerRefusal, ModuleDeclaration } from '../core/layout/declarations.js'
import type { BusEventDraft, BusEventRow, BusEventsQuery, BusWaitAsk } from '../core/ports/bus-contract.js'
import { pastCardOf } from '../../src/card/complexity.js'
import { INTAKE_ACTOR_PREFIX } from '../../src/card/grammar.js'
import { parseParkingFile } from '../../src/card/parking.js'
import { PLAN_FIELD } from '../../src/commands/intake/check.js'
import { OWNER_ANSWER_START } from '../core/command-registry/consumer-commands.js'
import { pnpmCommand } from '../core/command-registry/owner-commands.js'
import { OWNER } from '../core/decisions/inbox.js'
import { CARD_ADMITTED, CARD_MOVED, CARD_PLANNED, PLAN_OPENED } from '../core/events/events.js'
import { createsOwnerRefusals, MODULE_FILES, MODULES_KIND, readDeclarations } from '../core/layout/declarations.js'
import { DECLARATION_SUFFIX, DECLARATIONS_FOLDER } from '../core/layout/generated-files.js'
import { intakeChoicesQuestion } from '../core/ports/bus-questions.js'
import { createdPaths, withinTouches } from '../policy/touch-scope.js'
import { withWitnessRecords, witnessRecordsOf } from '../quality/witness-records.js'
import { admittedWithClosure, repositoryAt, RepositoryIndex } from './card-closure.js'

export type { AnswerScope, CardClosure } from './card-closure.js'
export { pathsOutsideTheClosure, recordedClosureOf } from './card-closure.js'

const SESSION_BY_HAND = 'by-hand'
export const RELEASE_FLAG = '--release'
export const OPEN_A_RELEASE = pnpmCommand('bus:request', 'plan --op open')

const HELD_WITHOUT_STATE = 'held'
const ARCHIVED_WITHOUT_STATE = 'archived'

export interface IntakeSlice<K extends string> {
  id: number
  ts: string | null
  card: number | null
  pr: number | null
  fields: { readonly [P in K]?: unknown }
}

export type AdmissionField = 'card' | 'bodySha' | 'confirmation' | 'source' | 'corrections'
export type AdmissionSlice = IntakeSlice<AdmissionField>

export interface AdmittedText {
  id: number
  card: string
  text: string
}

export type HeldCards = Pick<CardReads, 'cardsWithTheirLines'>

export interface IntakeWrites {
  append: (event: BusEventDraft) => boolean
  inTransaction: <T>(work: () => T) => T
}

export interface OpenedIntake extends IntakeWrites {
  close: () => void
}

export type OpenIntake = (busPath: string) => OpenedIntake

export interface IntakeWritePort<Bus> {
  appendEvent: (bus: Bus, event: BusEventDraft) => boolean
  inTransaction: <T>(bus: Bus, work: () => T) => T
}

export interface IntakeOpenPort<Bus extends { close: () => void }> extends IntakeWritePort<Bus> {
  open: (busPath: string) => Bus
}

export function intakeWritesOf<Bus>(bus: Bus, port: IntakeWritePort<Bus>): IntakeWrites {
  return {
    append: event => port.appendEvent(bus, event),
    inTransaction: work => port.inTransaction(bus, work),
  }
}

export function intakeOpenedBy<Bus extends { close: () => void }>(port: IntakeOpenPort<Bus>): OpenIntake {
  return (busPath) => {
    const bus = port.open(busPath)
    return { ...intakeWritesOf(bus, port), close: () => bus.close() }
  }
}

export interface IntakeRepository extends IntakeWrites {
  appendCard: (actor: string, event: CardEvent) => boolean
  witnessesRecorded: (query: BusEventsQuery) => BusEventRow[]
  admissionsBy: (actorPrefix: string) => AdmissionSlice[]
  hasAnAdmission: (cardId: number) => boolean
  admittedText: (cardId: number) => string | null
  latestTexts: () => AdmittedText[]
  archivedTexts: () => (AdmittedText & { state: string | null })[]
  archivedCards: () => number[]
  foreignNumbers: () => Set<number>
  planOpened: (release: string) => boolean
  planClosed: (release: string) => boolean
  plannedRelease: (cardId: number) => unknown
  cardsWithTheirLines: HeldCards['cardsWithTheirLines']
  cardIdsInEvents: () => readonly number[]
  calibrations: () => unknown[]
  latestPr: () => number
  alarmsBy: (actorPrefix: string) => { reason?: unknown, ref?: unknown }[]
  waitsOpenedBy: (actorPrefix: string) => { id?: unknown, text?: unknown }[]
  openChoiceWait: (ts: string, actor: string, ask: Omit<BusWaitAsk, 'lift'>) => string
}

export interface IntakeBusFile {
  read: <T>(absent: T, read: (intake: IntakeRepository) => T) => T
}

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

export function intakeAdmissions(intake: Pick<IntakeRepository, 'admissionsBy'>): IntakeAdmission[] {
  return intake.admissionsBy(INTAKE_ACTOR_PREFIX).flatMap(slice => admissionOf(slice) ?? [])
}

export function busIntakeAdmissions(file: IntakeBusFile): IntakeAdmission[] {
  return file.read([], intakeAdmissions)
}

function everAdmittedAs({ id, card, text }: AdmittedText, archived: string | null): [number, EverAdmitted] {
  return [id, { id, card, text, archived }]
}

export type CardAdmissionReads = Pick<IntakeRepository, 'admissionsBy' | 'admittedText' | 'archivedCards' | 'archivedTexts' | 'latestTexts' | 'witnessesRecorded'>

export function busCardAdmissions(intake: CardAdmissionReads): CardAdmissionsPort {
  const lookup = (cardId: number): RecordedIntake | null => {
    const admission = intakeAdmissions(intake).filter(entry => entry.task === String(cardId)).at(-1)
    if (admission === undefined)
      return null
    const text = intake.admittedText(cardId)
    return withWitnessRecords(text === null ? admission : { ...admission, text }, witnessRecordsOf(intake.witnessesRecorded, cardId))
  }
  const everAdmitted = (): EverAdmitted[] => [...new Map([
    ...intake.archivedTexts().map(admitted => everAdmittedAs(admitted, admitted.state ?? ARCHIVED_WITHOUT_STATE)),
    ...intake.latestTexts().map(admitted => everAdmittedAs(admitted, null)),
  ]).values()]
  return Object.assign(lookup, { everAdmitted, archivedCards: () => intake.archivedCards() })
}

interface AdmittedPlan { id: string, title: string, goal: string, file: string }

function admittedPlan(value: unknown): AdmittedPlan | null {
  const plan = value as Partial<Record<keyof AdmittedPlan, unknown>> | null
  const fields = [plan?.id, plan?.title, plan?.goal, plan?.file]
  return fields.every(field => typeof field === 'string' && field !== '') ? plan as AdmittedPlan : null
}

export function isOpenRelease(intake: Pick<IntakeRepository, 'planOpened' | 'planClosed'>, release: string): boolean {
  return intake.planOpened(release) && !intake.planClosed(release)
}

function releaseInBody(event: CardEvent): string | null {
  const { text } = event.payload
  if (typeof text !== 'string')
    return null
  const parsed = parseParkingFile(`${event.cardId}.md`, text)
  return parsed.kind === 'parked' ? parsed.parked.release : null
}

export type CardEventWrites = Pick<IntakeRepository, 'append' | 'appendCard' | 'hasAnAdmission' | 'inTransaction' | 'planClosed' | 'plannedRelease' | 'planOpened'>

function releaseToEnter(intake: CardEventWrites, event: CardEvent, flagged: string | undefined, planned: string | undefined): string | undefined {
  const named = releaseInBody(event)
  if (named === null)
    return flagged ?? planned
  if (flagged !== undefined && flagged !== named)
    throw new Error(`Refused: #${event.cardId} names release ${named} in its body and ${RELEASE_FLAG} names ${flagged}; keep one of them. Nothing was admitted.`)
  if (intake.plannedRelease(event.cardId) === named)
    return undefined
  if (!isOpenRelease(intake, named))
    throw new Error(`Refused: #${event.cardId} names release ${named} in its body, and that is no open release in the bus; open it with ${OPEN_A_RELEASE} first, or take the line out. Nothing was admitted.`)
  return named
}

function registerPlan(intake: CardEventWrites, event: CardEvent, release: string | undefined): void {
  if (event.type !== CARD_ADMITTED)
    return
  const plan = admittedPlan(event.payload[PLAN_FIELD])
  const recorded = { ts: event.ts, actor: OWNER, pr: null, head: null, legacy: false }
  if (plan !== null && !intake.planOpened(plan.id))
    intake.append({ ...recorded, type: PLAN_OPENED, cardId: null, dedupeKey: `${PLAN_OPENED}:intake:${plan.id}`, payload: { id: plan.id, title: plan.title, goal: plan.goal, plan_file: plan.file } })
  const into = releaseToEnter(intake, event, release, plan?.id)
  if (into !== undefined)
    intake.append({ ...recorded, type: CARD_PLANNED, cardId: event.cardId, dedupeKey: `${CARD_PLANNED}:${event.dedupeKey}:${into}`, payload: { release: into, card: event.cardId } })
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

export function busCardEvents(intake: CardEventWrites, session: string = SESSION_BY_HAND, release?: string, declarationsRoot?: string): CardEventPort {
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
    if (needsAnAdmission(event) && !intake.hasAnAdmission(event.cardId))
      throw new Error(`Refused: #${event.cardId} has no card.admitted in the bus, so the bus cannot hold its move; admit it first. Nothing was moved.`)
    intake.appendCard(actor, withClosure(event))
    registerPlan(intake, event, release)
  }
  const recordAll = (events: readonly CardEvent[]): void => {
    if (events.some(event => event.type === CARD_ADMITTED))
      refuseUnowned(events, modules())
    intake.inTransaction(() => events.forEach(record))
  }
  return Object.assign((event: CardEvent) => recordAll([event]), { allOrNothing: recordAll })
}

export function openChoicesWait(intake: Pick<IntakeRepository, 'inTransaction' | 'openChoiceWait' | 'waitsOpenedBy'>, text: string, at: Date, session: string = SESSION_BY_HAND): string {
  return intake.inTransaction(() => {
    const asked = intake.waitsOpenedBy(INTAKE_ACTOR_PREFIX).find(opened => opened.text === text)
    return typeof asked?.id === 'string' ? asked.id : intake.openChoiceWait(at.toISOString(), `${INTAKE_ACTOR_PREFIX}${session}`, { need: 'decision', question: intakeChoicesQuestion(text), command: OWNER_ANSWER_START })
  })
}

export type HeldCardReads = Pick<IntakeRepository, 'cardIdsInEvents' | 'cardsWithTheirLines' | 'foreignNumbers'>

function heldCardStates(intake: HeldCardReads): Map<string, string> {
  const held = new Map<string, string>()
  for (const card of intake.cardsWithTheirLines()) {
    if (card.state !== null)
      held.set(String(card.id), card.state)
  }
  for (const card of intake.cardIdsInEvents()) {
    if (!held.has(String(card)))
      held.set(String(card), HELD_WITHOUT_STATE)
  }
  return held
}

export function busHeldCards(intake: HeldCardReads): CardsOfTheBus {
  const held = heldCardStates(intake)
  const foreign = intake.foreignNumbers()
  return foreign.size === 0 ? held : Object.assign(held, { foreign })
}

export function busCardHistory(intake: Pick<IntakeRepository, 'calibrations'>): PastCard[] {
  return intake.calibrations().flatMap(calibration => pastCardOf(calibration) ?? [])
}
