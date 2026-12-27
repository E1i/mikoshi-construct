import type { ObstacleKind, WaitLifter } from '../../../scripts/core/events.js'
import type { BusCardStates } from '../../card/closed.js'
import type { PastCard } from '../../card/complexity.js'
import type { CardEvent } from '../../card/grammar.js'
import type { WitnessField } from '../../card/witness-fields.js'
import type { Ui } from '../../ui/console.js'
import type { Lore } from '../../ui/lore/index.js'
import type { CheckedCard, PlanLink } from './check.js'
import type { Confirmation } from './confirm.js'
import type { DraftCard } from './draft.js'
import type { CardsOfTheBus } from './numbers.js'
import type { SlicedCard } from './slice.js'
import { Buffer } from 'node:buffer'
import { existsSync, mkdirSync, readdirSync, readFileSync, readSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { CARD_ADMITTED, CARD_OBSTACLES, CARD_WAITING, WITNESS_DOWNGRADE } from '../../../scripts/core/events.js'
import { BUS_REQUEST_COMMAND } from '../../../scripts/core/owner-commands.js'
import { createdPaths, OWNER_MERGES } from '../../../scripts/policy/touch-scope.js'
import { ENDED_IN_BUS, endedCards } from '../../card/closed.js'
import { parseCard, WITNESSES_HEADING } from '../../card/grammar.js'
import { ownerPathsOf } from '../../card/owner-paths.js'
import { parseParkingFile, SHIFT_WHO, WINDOW_WHO } from '../../card/parking.js'
import { textSha } from '../../card/text-sha.js'
import { visualLineOf } from '../../card/visual-only.js'
import { fieldCommand, isWitnessFieldLine, witnessFieldsOf } from '../../card/witness-fields.js'
import { readMilestones } from '../../manifest.js'
import { DROPPED_CARD } from './admit.js'
import { CARD_REFERENCE, checkDraft, checkPlan, correctionText, deadFilterRefusals, invalidTestPatterns, nonPathTouchRefusals, PACKAGE_MANIFEST, PLAN_FIELD, publishedRootsOf } from './check.js'
import { awaitsConfirmation, bodySha, confirmationOf, confirmationToken, tokenConfirmation, windowShard } from './confirm.js'
import { parseDraft } from './draft.js'
import { DirectoryFacts } from './facts.js'
import { admittedNumbers, nextCardNumbers, parkedNumbers, parseTaken } from './numbers.js'
import { isDirectory, isWithin, parkingTree } from './parking-tree.js'
import { defaultContourMap, readContourMap, sharedCodeMaskRefusals } from './shared-code-masks.js'
import { cutSlices, openChoicesOf, sliceCards, sliceParents } from './slice.js'

export const FROM_STDIN = '-'

const STDIN_FD = 0
const STDIN_CHUNK_BYTES = 65536
const NOTHING_YET_RETRY_MS = 10

export type ChunkSource = (buffer: Buffer) => number

function nothingYet(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === 'EAGAIN'
}

function pause(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

export function readStdinToEnd(source: ChunkSource = buffer => readSync(STDIN_FD, buffer)): string {
  const chunks: Buffer[] = []
  const buffer = Buffer.alloc(STDIN_CHUNK_BYTES)
  for (;;) {
    let size: number
    try {
      size = source(buffer)
    }
    catch (error) {
      if (!nothingYet(error))
        throw error
      pause(NOTHING_YET_RETRY_MS)
      continue
    }
    if (size === 0)
      return Buffer.concat(chunks).toString('utf8')
    chunks.push(Buffer.from(buffer.subarray(0, size)))
  }
}

export function defaultParking(): string {
  return path.join(os.homedir(), '.construct', 'parking')
}

export const INTAKE_EXIT = {
  written: 0,
  dryRun: 0,
  refused: 1,
  awaiting: 2,
  admitted: 0,
  alreadyAdmitted: 0,
  waiting: 3,
} as const

export type CardEventPort = ((event: CardEvent) => void) & { allOrNothing?: (events: readonly CardEvent[]) => void, ownerWait?: (text: string) => string }

export type CardStatesPort = () => CardsOfTheBus
export type CardHistoryPort = () => readonly PastCard[]

export interface RecordedWitnessVerdict { verdict: string, detail: string }

export interface RecordedIntake { card: string, bodySha: unknown, ts: unknown, confirmation: unknown, source: unknown, text?: string, witnessRecords?: readonly RecordedWitnessVerdict[] }

export interface EverAdmitted { id: number, card: string, text: string, archived: string | null }

export interface BaseWitness { card: number, field: WitnessField }

export type BaseWitnessPort = (witnesses: readonly BaseWitness[], repository: string) => string | null

export interface CardWrites { touches: readonly string[], creates: readonly string[] }

export type ClosedPathsPort = (cardId: number, writes: CardWrites) => readonly string[]

export type CardAdmissionsPort = ((cardId: number) => RecordedIntake | null) & { everAdmitted?: () => readonly EverAdmitted[], archivedCards?: () => readonly number[], baseWitnesses?: BaseWitnessPort, closedPaths?: ClosedPathsPort }

export function baseWitnessRefusal(cards: readonly Pick<SlicedCard, 'id' | 'text'>[], admissions: CardAdmissionsPort | undefined, repository: string, recordedText = ''): string | null {
  const admitted = witnessFieldsOf(recordedText) ?? []
  const sameOnTheBase = (field: WitnessField): boolean => admitted.some(known => known.base === field.base && fieldCommand(known) === fieldCommand(field))
  const witnesses = cards.flatMap(card => (witnessFieldsOf(card.text) ?? [])
    .filter(field => field.base !== 'pass' && !sameOnTheBase(field))
    .map(field => ({ card: card.id, field })))
  return witnesses.length === 0 ? null : admissions?.baseWitnesses?.(witnesses, repository) ?? null
}

function writesOf(card: Pick<SlicedCard, 'file' | 'text'>): CardWrites {
  const parsed = parseParkingFile(path.basename(card.file), card.text)
  return parsed.kind === 'refused' ? { touches: [], creates: [] } : { touches: parsed.parked.task.touches, creates: parsed.parked.creates }
}

function closedPathsText(cardId: number, closed: readonly string[]): string {
  return `#${cardId} is not admitted: its touches or creates reach ${closed.join(', ')}, and the client lets no card session write there; take ${closed.length === 1 ? 'that path' : 'those paths'} out, narrowing a glob that covers more, or give the card to the window with who: ${WINDOW_WHO}`
}

export function closedPathRefusals(cards: readonly Pick<SlicedCard, 'id' | 'file' | 'text' | 'who'>[], admissions: CardAdmissionsPort | undefined): string[] {
  return cards.filter(card => card.who === SHIFT_WHO).flatMap((card) => {
    const closed = admissions?.closedPaths?.(card.id, writesOf(card)) ?? []
    return closed.length === 0 ? [] : [closedPathsText(card.id, closed)]
  })
}

export interface IntakeObstacle {
  kind: ObstacleKind
  lifter: WaitLifter
  detail: string
  since: string
  deadline: string
}

const MINUTE_MS = 60_000
export const HELD_FOR_CONFIRMATION = 'held.for.confirmation'
export const ASKS_THE_WINDOW = 'asks.the.window'

export function intakeObstacle(kind: ObstacleKind, detail: string, at: Date): IntakeObstacle {
  const term = CARD_OBSTACLES[kind]
  return { kind, lifter: term.lifter, detail, since: at.toISOString(), deadline: new Date(at.getTime() + term.deadlineMinutes * MINUTE_MS).toISOString() }
}

export function waitRecordText(wait: IntakeObstacle): string {
  return `${wait.kind} ${wait.detail}, the ${wait.lifter} lifts it by ${wait.deadline}`
}

export function waitRecord(wait: IntakeObstacle): { code: ObstacleKind, detail: string } {
  return { code: wait.kind, detail: waitRecordText(wait) }
}

function confirmationObstacleKind(): ObstacleKind {
  return windowShard() === null ? 'owner' : 'stopped'
}

export function heldEvent(card: Pick<SlicedCard, 'id'>, token: string, at: Date): CardEvent {
  const wait = intakeObstacle(confirmationObstacleKind(), `#${card.id} held until its corrections are confirmed with --confirm ${token}`, at)
  return { type: CARD_WAITING, cardId: card.id, ts: wait.since, dedupeKey: `${CARD_WAITING}:${HELD_FOR_CONFIRMATION}:${card.id}:${token}`, payload: { reason: HELD_FOR_CONFIRMATION, ...waitRecord(wait) } }
}

export function windowEvent(card: Pick<SlicedCard, 'id' | 'who' | 'text'>, at: Date): CardEvent[] {
  if (card.who !== WINDOW_WHO)
    return []
  const wait = intakeObstacle('stopped', `#${card.id} given to the window: its unclear fields and slices are a question to the window`, at)
  return [{ type: CARD_WAITING, cardId: card.id, ts: wait.since, dedupeKey: `${CARD_WAITING}:${ASKS_THE_WINDOW}:${card.id}:${bodySha(card.text)}`, payload: { reason: ASKS_THE_WINDOW, ...waitRecord(wait) } }]
}

export function waitingEvent(cardId: number, waitingOn: readonly number[], at: Date): CardEvent {
  const wait = intakeObstacle('depends', `${waitingOn.map(id => `#${id}`).join(', ')} not merged`, at)
  return { type: CARD_WAITING, cardId, ts: wait.since, dedupeKey: `${CARD_WAITING}:${cardId}:${waitingOn.join(',')}`, payload: { depends: waitingOn, ...waitRecord(wait) } }
}

export function downgradeEvent(cardId: number, downgrades: readonly string[], actions: readonly string[], questions: readonly object[], sha: string, at: Date): CardEvent {
  const wait = intakeObstacle('owner', actions.join('; '), at)
  return { type: CARD_WAITING, cardId, ts: wait.since, dedupeKey: `${CARD_WAITING}:${WITNESS_DOWNGRADE}:${cardId}:questions:${sha}`, payload: { reason: WITNESS_DOWNGRADE, witnesses: downgrades, actions, questions, bodySha: sha, ...waitRecord(wait) } }
}

export function openCardTextsBeside(cardId: number, cards: BusCardStates | undefined, admissions: CardAdmissionsPort | undefined): string[] {
  if (cards === undefined || admissions === undefined)
    return []
  return [...cards]
    .filter(([id, state]) => Number(id) !== cardId && !ENDED_IN_BUS.has(state) && state !== DROPPED_CARD)
    .flatMap(([id]) => admissions(Number(id))?.text ?? [])
}

export function askOpenChoices(names: readonly string[], open: readonly string[], events: CardEventPort | undefined): string | null {
  const listed = open.map((choice, index) => `(${index + 1}) ${choice}`).join('; ')
  return events?.ownerWait?.(`The draft of ${names.join(', ')} is not admitted until its open choices are settled: ${listed}. Settle all of them in one answer`) ?? null
}

export function recordIntake(records: readonly CardEvent[], events: CardEventPort | undefined): void {
  if (events?.allOrNothing !== undefined) {
    events.allOrNothing(records)
    return
  }
  for (const record of records)
    events?.(record)
}

function admissionOf(line: string): { depends: number[], decision: string | null, contour: string | null } {
  const parsed = parseCard(line)
  return parsed.kind === 'card' ? { depends: parsed.card.depends, decision: parsed.card.decision, contour: parsed.card.contour } : { depends: [], decision: null, contour: null }
}

export function admittedRecord(card: SlicedCard, confirmation: Confirmation, at: Date, source?: string): CardEvent {
  const ts = at.toISOString()
  const sha = bodySha(card.text)
  return {
    type: CARD_ADMITTED,
    cardId: card.id,
    ts,
    dedupeKey: `${CARD_ADMITTED}:${card.id}:${sha}:${ts}`,
    payload: {
      card: card.line,
      ...admissionOf(card.line),
      confirmation,
      corrections: card.corrections.map(correctionText),
      bodySha: sha,
      text: card.text,
      textSha: textSha(card.text),
      ...(source === undefined ? {} : { source }),
      ...(card.parent === undefined ? {} : { parent: card.parent }),
    },
  }
}

export interface IntakeOptions {
  admit?: string
  draft: string | undefined
  taken: string | undefined
  parking: string
  parkingRoot?: string
  contourMap?: string
  dir: string
  dryRun: boolean
  confirm?: string
  autoConfirm: boolean
  readStdin: () => string
  events?: CardEventPort
  cardStates?: CardStatesPort
  cardHistory?: CardHistoryPort
  admissions?: CardAdmissionsPort
}

type Refusal = 'admitWithDraft' | 'noDraft' | 'noTaken' | 'bothFromStdin' | 'unreadable' | 'invalid' | 'invalidTestPattern' | 'sharedCodeMask'

export type IntakeResult
  = | { status: 'refused', refusal: Refusal, detail: string[] }
    | { status: 'written', parking: string, cards: SlicedCard[], autoConfirm: boolean, inBus: boolean, windowShard: string | null }
    | { status: 'dryRun', parking: string, cards: SlicedCard[], open: string[] }
    | { status: 'openChoices', parking: string, cards: SlicedCard[], open: string[], wait: string | null }
    | { status: 'awaiting', parking: string, cards: SlicedCard[], token: string, stale: boolean }

const REFUSAL_LINE: Record<Refusal, (lore: Lore, detail: string[]) => string> = {
  admitWithDraft: lore => lore.intakeRefusedAdmitWithDraft,
  noDraft: lore => lore.intakeRefusedNoDraft,
  noTaken: lore => lore.intakeRefusedNoTaken,
  bothFromStdin: lore => lore.intakeRefusedBothFromStdin,
  unreadable: (lore, detail) => lore.intakeRefusedUnreadable(detail.join('; ')),
  invalid: lore => lore.intakeRefusedInvalid,
  invalidTestPattern: lore => lore.intakeRefusedInvalidTestPattern,
  sharedCodeMask: lore => lore.intakeRefusedSharedCodeMask,
}

const LISTED_REFUSALS: readonly Refusal[] = ['invalid', 'invalidTestPattern', 'sharedCodeMask']

function refused(refusal: Refusal, detail: string[] = []): IntakeResult {
  return { status: 'refused', refusal, detail }
}

function readInput(source: string, readStdin: () => string): string {
  return source === FROM_STDIN ? readStdin() : readFileSync(source, 'utf8')
}

function parkedFiles(parking: string): string[] {
  return existsSync(parking) ? readdirSync(parking) : []
}

function parkingsSharingNumbers(parking: string, root: string): string[] {
  return isWithin(root, parking) ? [...new Set([parking, ...parkingTree(root)])] : [parking]
}

const ADMITTED_WITHOUT_STATE = 'held'
const RUNS_AND_WITNESSES = 2
const ANY_NAME = '<any>'
const DERIVED_VISUAL_LINE = visualLineOf({ name: ANY_NAME, styles: ['**'], markup: [], logic: [] }, ['any'], [`\`${ANY_NAME} geometry-witness.mjs\``])!

interface AdmittedCard { id: number, state: string, line: string, body: string }

function bodyUnderTheHeader(text: string): string {
  const lines = text.split('\n')
  return lines.slice(lines.findIndex(line => line.trim() === '') + 1).join('\n').trim()
}

function admittedCards(cards: BusCardStates | undefined, ever: readonly EverAdmitted[]): AdmittedCard[] {
  return ever.map(({ id, card, text, archived }) => ({ id, state: archived ?? cards?.get(String(id)) ?? ADMITTED_WITHOUT_STATE, line: card, body: bodyUnderTheHeader(text) }))
}

function archivedNumbers(cards: CardsOfTheBus | undefined, ever: readonly EverAdmitted[]): number[] {
  return ever.filter(({ id, archived }) => archived !== null && cards?.foreign?.has(id) !== true).map(({ id }) => id)
}

function isDerivedVisualLine(line: string): boolean {
  const [opening, middle] = DERIVED_VISUAL_LINE.split(ANY_NAME)
  return line.startsWith(opening!) && line.includes(middle!)
}

function withoutTheVisualLine(paragraphs: string, at: 'first' | 'last'): string {
  const lines = paragraphs.trim().split('\n')
  const derived = lines.at(at === 'first' ? 0 : -1)!
  if (!isDerivedVisualLine(derived))
    return lines.join('\n')
  return (at === 'first' ? lines.slice(1) : lines.slice(0, -1)).join('\n').trim()
}

function opensWithItsOnlyWitnessBlock(text: string): boolean {
  const openings = text.split('\n').flatMap((line, index) => isWitnessFieldLine(line) || line.trim() === WITNESSES_HEADING ? [index] : [])
  return openings.length > 0 && openings.length <= RUNS_AND_WITNESSES && openings.every((line, index) => line === index)
}

function carriesTheTask(body: string, task: string): boolean {
  const goal = withoutTheVisualLine(task, 'last')
  return body.startsWith(`${goal}\n\n`) && opensWithItsOnlyWitnessBlock(withoutTheVisualLine(body.slice(goal.length), 'first'))
}

function alreadyAdmitted(drafted: readonly Pick<DraftCard, 'name' | 'task'>[], admitted: readonly AdmittedCard[]): string[] {
  return drafted.flatMap(card => admitted
    .filter(known => known.line.startsWith(`#${known.id} ${card.name} `) && carriesTheTask(known.body, card.task))
    .map(known => `${card.name}: already admitted as #${known.id} (${known.state}) with the same task text; edit that card with ${BUS_REQUEST_COMMAND} amend --card ${known.id}`))
}

export function runIntake(options: IntakeOptions): IntakeResult {
  if (options.admit !== undefined)
    return refused('admitWithDraft')
  if (options.draft === undefined)
    return refused('noDraft')
  if (options.taken === undefined)
    return refused('noTaken')
  if (options.draft === FROM_STDIN && options.taken === FROM_STDIN)
    return refused('bothFromStdin')
  let draftText: string
  let takenText: string
  let ownerMerges: string | null
  let published: string[] | undefined
  let milestones: string[] | undefined
  if (!isDirectory(options.dir))
    return refused('unreadable', [`${options.dir} is not a directory`])
  try {
    draftText = readInput(options.draft, options.readStdin)
    takenText = readInput(options.taken, options.readStdin)
    const ownerMergesFile = path.join(options.dir, OWNER_MERGES)
    ownerMerges = existsSync(ownerMergesFile) ? readFileSync(ownerMergesFile, 'utf8') : null
    const packageManifestFile = path.join(options.dir, PACKAGE_MANIFEST)
    published = existsSync(packageManifestFile) ? publishedRootsOf(readFileSync(packageManifestFile, 'utf8')) : undefined
    milestones = readMilestones(options.dir)
  }
  catch (error) {
    return refused('unreadable', [error instanceof Error ? error.message : String(error)])
  }
  const draft = parseDraft(draftText)
  if (draft.kind === 'refused')
    return refused('invalid', draft.reasons)
  const plan = checkPlan(draft.plan, draft.cards, options.dir)
  if (plan?.kind === 'refused')
    return refused('invalid', plan.reasons)
  const invalidPatterns = invalidTestPatterns(draft.cards)
  if (invalidPatterns.length > 0)
    return refused('invalidTestPattern', invalidPatterns)
  const repository = new DirectoryFacts(options.dir, process.env.PATH ?? '')
  const nonPaths = [...nonPathTouchRefusals(draft.cards, repository), ...deadFilterRefusals(draft.cards, repository)]
  if (nonPaths.length > 0)
    return refused('invalid', nonPaths)
  const taken = parseTaken(takenText)
  if (taken.kind === 'refused')
    return refused('invalid', [taken.reason])
  const cards = options.cardStates?.()
  const everAdmitted = options.admissions?.everAdmitted?.() ?? []
  const admittedBefore = admittedCards(cards, everAdmitted)
  const repeated = alreadyAdmitted(draft.cards, admittedBefore)
  if (repeated.length > 0)
    return refused('invalid', repeated)
  const parked = cards === undefined ? parkingsSharingNumbers(options.parking, options.parkingRoot ?? defaultParking()).flatMap(dir => parkedNumbers(parkedFiles(dir))) : []
  const outsideTheBus = [...taken.numbers, ...parked, ...archivedNumbers(cards, everAdmitted)]
  const numbers = nextCardNumbers(cards, outsideTheBus, draft.cards.length)
  const ended = endedCards(cards)
  const checked = checkDraft(draft.cards, numbers, {
    taken: new Set(taken.numbers),
    parked: knownCards([...parked, ...numbers], cards, options.admissions),
    done: ended,
    merged: ended,
    repository,
    ...(ownerMerges === null ? {} : { ownerMerges: ownerPathsOf(ownerMerges) }),
    ...(published === undefined ? {} : { published }),
  })
  const absent = absentInDraft(checked, numbers, cards, options.admissions)
  if (absent.length > 0)
    return refused('invalid', absent)
  const contourMap = readContourMap(options.contourMap ?? defaultContourMap())
  const masks = checked.flatMap(card => sharedCodeMaskRefusals(card.touches, createdPaths(card.creates), contourMap))
  if (masks.length > 0)
    return refused('sharedCodeMask', masks)
  const history = options.cardHistory?.() ?? []
  const slice = sliceCards(checked, numbers, repository, [], history)
  if (slice.kind === 'refused')
    return refused('invalid', slice.reasons)
  const unlisted = unlistedMilestones(slice.cards, milestones)
  if (unlisted.length > 0)
    return refused('invalid', unlisted)
  const cutBySlices = slice.cards.some(card => card.slices.length > 0)
  const cut = cutBySlices ? cutSlices(checked, slice.cards) : checked
  const repeatedAsWritten = alreadyAdmitted(cut, admittedBefore)
  if (repeatedAsWritten.length > 0)
    return refused('invalid', repeatedAsWritten)
  const parkedSlice = cutBySlices ? sliceCards(cut, nextCardNumbers(cards, outsideTheBus, cut.length), repository, sliceParents(slice.cards), history) : slice
  if (parkedSlice.kind === 'refused')
    return refused('invalid', parkedSlice.reasons)
  const open = openChoicesOf(draft.choices, slice.cards.some(card => card.unclear.length > 0) ? slice.cards : parkedSlice.cards)
  if (options.dryRun)
    return { status: 'dryRun', parking: options.parking, cards: slice.cards, open }
  if (open.length > 0)
    return { status: 'openChoices', parking: options.parking, cards: slice.cards, open, wait: askOpenChoices(draft.cards.map(card => card.name), open, options.events) }
  const token = confirmationToken(slice.cards)
  if (!options.autoConfirm && awaitsConfirmation(slice.cards) && options.confirm !== token)
    return { status: 'awaiting', parking: options.parking, cards: slice.cards, token, stale: options.confirm !== undefined }
  const closed = closedPathRefusals(parkedSlice.cards, options.admissions)
  if (closed.length > 0)
    return refused('invalid', closed)
  const notRedOnTheBase = baseWitnessRefusal(parkedSlice.cards, options.admissions, options.dir)
  if (notRedOnTheBase !== null)
    return refused('invalid', [notRedOnTheBase])
  const at = new Date()
  const written = options.events === undefined ? parkCards(parkedSlice.cards, options.parking) : parkedSlice.cards
  const confirmation = (card: SlicedCard): Confirmation => (cutBySlices && !options.autoConfirm ? tokenConfirmation() : confirmationOf(card, options.autoConfirm))
  const admitted = written.map((card, index) => withPlan(admittedRecord(card, confirmation(card), at), plan?.link, cut[index]?.item))
  recordIntake([...admitted, ...written.flatMap(card => windowEvent(card, at))], options.events)
  return { status: 'written', parking: options.parking, cards: written, autoConfirm: options.autoConfirm, inBus: options.events !== undefined, windowShard: windowShard() }
}

function unlistedMilestones(cards: readonly SlicedCard[], milestones: readonly string[] | undefined): string[] {
  return cards.flatMap((card) => {
    const parsed = parseCard(card.line, milestones)
    return parsed.kind === 'refused' ? [parsed.reason] : []
  })
}

export function knownCards(parked: Iterable<number>, bus: BusCardStates | undefined, admissions: CardAdmissionsPort | undefined): Set<number> {
  return new Set([...parked, ...admittedNumbers(bus), ...(admissions?.archivedCards?.() ?? [])])
}

export function absentDepends(depends: readonly number[], cards: BusCardStates | undefined, admissions: CardAdmissionsPort | undefined): number[] {
  const unheld = cards === undefined ? [] : depends.filter(id => !cards.has(String(id)))
  if (unheld.length === 0)
    return []
  const archived = new Set(admissions?.archivedCards?.() ?? [])
  return unheld.filter(id => !archived.has(id))
}

export function dependsOnAbsent(card: string, absent: readonly number[]): string {
  const named = absent.map(id => `#${id}`).join(', ')
  return `${card} depends on ${named}, which the bus holds no card for, so it would wait for ever; admit ${named} first, or take ${named} out of its depends`
}

function absentInDraft(checked: readonly CheckedCard[], numbers: readonly number[], cards: BusCardStates | undefined, admissions: CardAdmissionsPort | undefined): string[] {
  return checked.flatMap((card, at) => {
    const outsideTheDraft = card.depends.flatMap((reference) => {
      const id = CARD_REFERENCE.exec(reference)?.[1]
      const drafted = numbers.some((number, other) => other !== at && number === Number(id))
      return id === undefined || drafted ? [] : [Number(id)]
    })
    const absent = absentDepends(outsideTheDraft, cards, admissions)
    return absent.length === 0 ? [] : [dependsOnAbsent(card.name, absent)]
  })
}

function withPlan(record: CardEvent, link: PlanLink | undefined, item: string | undefined): CardEvent {
  return link === undefined || item === undefined ? record : { ...record, payload: { ...record.payload, [PLAN_FIELD]: { ...link, item } } }
}

function parkCards(cards: readonly SlicedCard[], parking: string): SlicedCard[] {
  mkdirSync(parking, { recursive: true })
  for (const card of cards)
    writeFileSync(path.join(parking, card.file), card.text, { flag: 'wx' })
  return [...cards]
}

export function printOpenChoices(ui: Ui, open: readonly string[], wait: string | null): number {
  ui.flatline(ui.lore.intakeOpenChoices(open.length, wait))
  for (const choice of open)
    ui.line(`  - ${choice}`)
  return INTAKE_EXIT.waiting
}

export function printIntake(ui: Ui, result: IntakeResult): number {
  if (result.status === 'refused') {
    ui.flatline(REFUSAL_LINE[result.refusal](ui.lore, result.detail))
    if (LISTED_REFUSALS.includes(result.refusal)) {
      for (const reason of result.detail)
        ui.line(`  - ${reason}`)
    }
    return INTAKE_EXIT.refused
  }
  if (result.status === 'openChoices')
    return printOpenChoices(ui, result.open, result.wait)
  if (result.status === 'awaiting' && result.stale)
    ui.flatline(ui.lore.intakeConfirmStale)
  for (const card of result.cards) {
    if (result.status === 'dryRun')
      ui.line(card.text)
    else if (result.status === 'awaiting')
      ui.line(ui.lore.intakeAwaitingCard(card.line, card.whole))
    else if (result.inBus)
      ui.ok(ui.lore.intakeAdmitted(`#${card.id}`, card.line, true))
    else
      ui.ok(ui.lore.intakeWritten(path.join(result.parking, card.file), card.line))
    if (result.status !== 'dryRun') {
      for (const correction of card.corrections)
        ui.line(ui.theme.dim(`  ${ui.lore.intakeCorrected(correctionText(correction))}`))
    }
    if (card.corrections.length > 0 && result.status === 'written')
      ui.line(ui.theme.dim(`  ${ui.lore.intakeConfirmed(card.corrections.length, result.autoConfirm, result.inBus, result.windowShard)}`))
    else if (card.corrections.length > 0)
      ui.line(ui.theme.dim(`  ${ui.lore.intakeCorrections(card.corrections.length)}`))
    if (result.status !== 'dryRun' && card.whole === undefined) {
      for (const line of [...card.seam, ...card.risk])
        ui.line(ui.theme.dim(`  ${line}`))
    }
  }
  if (result.status === 'dryRun')
    ui.line(ui.lore.intakeDryRun(result.parking))
  if (result.status === 'dryRun' && result.open.length > 0)
    return printOpenChoices(ui, result.open, null)
  if (result.status === 'awaiting')
    ui.line(ui.lore.intakeAwaiting(result.parking, result.token))
  return INTAKE_EXIT[result.status]
}
