import type { DecisionsPort } from '../../../scripts/policy/decisions/decisions.js'
import type { BusCardStates } from '../../card/closed.js'
import type { ParkedTask } from '../../card/parking.js'
import type { Ui } from '../../ui/console.js'
import type { Lore } from '../../ui/lore/index.js'
import type { CardHeadPort, CardTreeReader } from '../test-runner.js'
import type { BaseScope } from './base-scope.js'
import type { CheckedCard } from './check.js'
import type { Confirmation } from './confirm.js'
import type { DraftCard } from './draft.js'
import type { RepositoryFacts } from './facts.js'
import type { CardAdmissionsPort, CardEventPort, CardStatesPort, RecordedIntake } from './index.js'
import type { LiveCard } from './settle-touches.js'
import type { SlicedCard } from './slice.js'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { CARD_ADMITTED } from '../../../scripts/core/events.js'
import { decisionCommand, InMemoryDecisions } from '../../../scripts/policy/decisions/decisions.js'
import { createdPaths, OWNER_MERGES } from '../../../scripts/policy/touch-scope.js'
import { endedCards } from '../../card/closed.js'
import { ADMIT_SOURCE, cardLine, parseCard, UNCLEAR_PREFIX } from '../../card/grammar.js'
import { ownerPathsOf } from '../../card/owner-paths.js'
import { parseParkingFile } from '../../card/parking.js'
import { priorityLineOf, withKeptPriority } from '../../card/text-sha.js'
import { renderedWitness, runsFieldOf, witnessesOf, witnessFieldsOf } from '../../card/witness-fields.js'
import { readMilestones } from '../../manifest.js'
import { withinScope } from '../test-runner.js'
import { admittedLine, admittedText, ids, withRunsLine } from './admit-text.js'
import { createdPathsAreTheChange, loweredWitness, unreplacedDowngrades, unreplacedFieldDowngrades, untransferred, withoutDead, withoutRefinements, witnessDowngrades, witnessIdIn, witnessTransferIsNoDowngrade, writtenByTheOwner } from './admit-witnesses.js'
import { CARD_REFERENCE, checkDraft, correctionText, deadFilterRefusals, invalidTestPatterns, nonPathTouchRefusals, PACKAGE_MANIFEST, publishedRootsOf, unreachableCreatesRefusal } from './check.js'
import { bodySha, bodyShaWithoutTouches, confirmationOf, confirmationToken, isConfirmation, sameHeader, tokenConfirmation, windowShard } from './confirm.js'
import { allowancesRecorded, downgradeQuestion, ownerKeptTheWitness } from './downgrade-answer.js'
import { largeCardRefusal } from './draft.js'
import { DirectoryFacts } from './facts.js'
import { absentDepends, admittedRecord, askOpenChoices, baseWitnessRefusal, closedPathRefusals, defaultParking, dependsOnAbsent, downgradeEvent, heldEvent, INTAKE_EXIT, knownCards, openCardTextsBeside, printOpenChoices, recordIntake, waitingEvent, windowEvent } from './index.js'
import { parkedNumbers } from './numbers.js'
import { isWithin, parkingTree } from './parking-tree.js'
import { needsPersonAtAdmit, seamRefusal, settleTouches, withoutNotes } from './settle-touches.js'
import { defaultContourMap, readContourMap, sharedCodeMaskRefusals } from './shared-code-masks.js'
import { WHOLE_PREFIX } from './slice.js'

export const CARD_HEADER = 'card: '
export const AMEND_SOURCE = 'amend'
type AdmitSource = typeof ADMIT_SOURCE | typeof AMEND_SOURCE | 'revive'

export interface AdmitOptions {
  file: string
  body?: string
  dir: string
  dryRun: boolean
  confirm?: string
  autoConfirm: boolean
  parkingRoot?: string
  contourMap?: string
  events?: CardEventPort
  cardStates?: CardStatesPort
  admissions?: CardAdmissionsPort
  decisions?: DecisionsPort
  cardWaits?: BlockingCardsPort
  cardHead?: CardHeadPort
  writeRuns?: boolean
  priorityEdited?: boolean
  source?: AdmitSource
}

function nameFilterTree(base: DirectoryFacts, head: CardTreeReader | null, created: readonly string[]): RepositoryFacts & Pick<DirectoryFacts, 'read'> {
  const read = (relative: string): string | null => head === null ? base.read(relative) : head(relative)
  return {
    exists: relative => !withinScope(relative, created) && (head === null ? base.exists(relative) : head(relative) !== null),
    read,
    pathsNamed: segment => base.pathsNamed(segment),
    commandResolves: word => base.commandResolves(word),
    testsCovering: touches => base.testsCovering(touches),
  }
}

export interface BlockingCard {
  card: number
  why: string
}

export type BlockingCardsPort = (cardId: number) => BlockingCard[]

type RefusedWithReasons = 'invalidTestPattern' | 'sharedCodeMask'

const REFUSED_WITH_REASONS: Record<RefusedWithReasons, (lore: Lore) => string> = {
  invalidTestPattern: lore => lore.intakeRefusedInvalidTestPattern,
  sharedCodeMask: lore => lore.intakeRefusedSharedCodeMask,
}

export type AdmitResult
  = | { status: 'refused', why: string }
    | { status: 'invalidTestPattern', reasons: string[] }
    | { status: 'sharedCodeMask', reasons: string[] }
    | { status: 'openChoices', file: string, card: SlicedCard, open: string[], wait: string | null }
    | { status: 'admitted' | 'alreadyAdmitted' | 'dryRun', file: string, card: SlicedCard, autoConfirm: boolean, source: AdmitSource, inBus: boolean, event: number | null, windowShard: string | null }
    | { status: 'awaiting', file: string, card: SlicedCard, token: string, stale: boolean }
    | { status: 'waiting', file: string, card: SlicedCard, waitingOn: number[], inBus: boolean, dryRun: boolean }
    | { status: 'ownerWait', file: string, card: SlicedCard, downgrades: string[], actions: string[], asked: string[], command: string, inBus: boolean, dryRun: boolean }

const DOWNGRADE_ALLOWANCE = 'разрешить понижение свидетеля'
const GENERAL_DOWNGRADE_ALLOWANCE = 'разрешить понижение свидетелей у '
const LISTED_DOWNGRADE_ALLOWANCE = 'разрешить понижение свидетелей'
const DOWNGRADE_WORD = 'понижение'
export const EQUIVALENT_REPLACEMENT_ALLOWANCE = 'разрешить равноценную замену свидетеля:'
const CARD_SEPARATOR = /,\s*|\s+и\s+/
const ALLOWED_CARDS = new RegExp(`^#[1-9]\\d*(?:(?:${CARD_SEPARATOR.source})#[1-9]\\d*)*`)
export const DROPPED_CARD = 'dropped'
const REGEX_SPECIAL = /[.*+?^${}()|[\]\\]/g
const NO_DECISIONS = new InMemoryDecisions([])

function allowanceById(cardId: number, witnessId: string): string {
  return `${DOWNGRADE_ALLOWANCE} #${cardId} ${witnessId}`
}

export function downgradeAction(cardId: number, witness: string, admitted: readonly string[]): string {
  return allowanceById(cardId, witnessIdIn(admitted, witness))
}

export function downgradeCommand(cardId: number, witnesses: readonly string[], admitted: readonly string[]): string {
  const ids = witnesses.map(witness => witnessIdIn(admitted, witness))
  const phrase = ids.length === 1 ? allowanceById(cardId, ids[0]!) : `${LISTED_DOWNGRADE_ALLOWANCE} #${cardId} ${ids.join(' ')}`
  return decisionCommand(phrase, [cardId])
}

function draftOf(parked: ParkedTask): DraftCard {
  const { card, touches, body } = parked.task
  return {
    name: card.name,
    kind: card.kind,
    milestone: card.milestone,
    size: card.size,
    contour: card.contour,
    decision: card.decision,
    touches,
    depends: card.depends.map(id => `#${id}`),
    blocks: card.blocks.map(id => `#${id}`),
    creates: parked.creates,
    task: body,
    witnesses: witnessesOf(body),
    runs: runsFieldOf(body),
    unclear: [],
  }
}

function noteOf(body: string, prefix: string): string[] {
  return body.split('\n').filter(line => line.startsWith(prefix)).map(line => line.slice(prefix.length).trim())
}

function unmergedKnown(references: readonly string[], parked: ReadonlySet<number>, cards: BusCardStates | undefined, done: ReadonlySet<string>): number[] {
  return references.flatMap((reference) => {
    const id = CARD_REFERENCE.exec(reference)?.[1]
    const known = id !== undefined && (parked.has(Number(id)) || done.has(id) || cards?.has(id) === true)
    return known ? [Number(id)] : []
  })
}

function neverMergingDepends(cardId: number, depends: readonly number[], recorded: RecordedIntake | null, cards: BusCardStates | undefined, admissions: CardAdmissionsPort | undefined): string | null {
  const dropped = depends.filter(id => cards?.get(String(id)) === DROPPED_CARD)
  const absent = absentDepends(newlyBound(depends, recorded), cards, admissions)
  return dropped.length > 0 ? dependsOnDropped(cardId, dropped) : absent.length > 0 ? dependsOnAbsent(`#${cardId}`, absent) : null
}

function dependsOnDropped(cardId: number, dropped: readonly number[]): string {
  const named = dropped.map(id => `#${id}`).join(', ')
  return `#${cardId} depends on ${named}, dropped in the bus and never merging, so it would wait for ever; take ${named} out of its depends`
}

interface BlockingStep extends BlockingCard {
  from: number
}

const DEPENDS_WHY = 'depends on '

function waitsBackOn(cardId: number, start: number, cardWaits: BlockingCardsPort): BlockingStep[] | null {
  const seen = new Set<number>()
  const walk = (from: number): BlockingStep[] | null => {
    if (seen.has(from))
      return null
    seen.add(from)
    for (const wait of cardWaits(from)) {
      const step = { from, ...wait }
      const rest = wait.card === cardId ? [] : walk(wait.card)
      if (rest !== null)
        return [step, ...rest]
    }
    return null
  }
  return walk(start)
}

function stepText(step: BlockingStep): string {
  return step.why.startsWith(DEPENDS_WHY) ? `#${step.from} ${step.why}` : `#${step.from} waits on #${step.card} (${step.why})`
}

function waitCycleText(cardId: number, depended: number, chain: readonly BlockingStep[]): string {
  const none = chain.length === 1 ? 'neither ever moves' : 'none of them ever moves'
  return `#${cardId} depends on #${depended}, and ${chain.map(stepText).join(', ')}, so ${none}; drop the depends or settle #${cardId} first`
}

function newlyBound(depends: readonly number[], recorded: RecordedIntake | null): number[] {
  const parsed = recorded === null ? null : parseCard(recorded.card)
  const bound = new Set(parsed?.kind === 'card' ? parsed.card.depends : [])
  return depends.filter(id => !bound.has(id))
}

function waitCycle(cardId: number, depends: readonly number[], cardWaits: BlockingCardsPort | undefined): string | null {
  if (cardWaits === undefined)
    return null
  for (const depended of depends) {
    const chain = waitsBackOn(cardId, depended, cardWaits)
    if (chain !== null)
      return waitCycleText(cardId, depended, chain)
  }
  return null
}

export function ownerAllowed(decisions: DecisionsPort, cardId: number, downgrades: readonly string[], admitted: readonly string[]): boolean {
  const allowing = writtenByTheOwner(decisions).filter(decision => decision.cards.includes(cardId)).map(decision => allowancesRecorded(decision.words))
  return downgrades.every(witness => allowing.some(words => namesTheWitness(words, witness, cardId, admitted) || phraseNamesCard(words, GENERAL_DOWNGRADE_ALLOWANCE, cardId)))
}

function namesTheWitness(line: string, witness: string, cardId: number, admitted: readonly string[]): boolean {
  const proseNamed = renderedWitness(witness) === null && phraseNamesCard(line, `${DOWNGRADE_ALLOWANCE} ${witness} у `, cardId)
  return proseNamed || namesTheId(line, cardId, witnessIdIn(admitted, witness))
}

function namesTheId(words: string, cardId: number, witnessId: string): boolean {
  const card = new RegExp(`(?<![\\w#])#${cardId}(?!\\d)`, 'u')
  const witness = new RegExp(`(?<!\\w)${witnessId.replace(REGEX_SPECIAL, '\\$&')}(?!\\w)`, 'u')
  return words.toLowerCase().includes(DOWNGRADE_WORD) && card.test(words) && witness.test(words)
}

const MOVE_JOINER = '\\s*(?:→|->|=>)\\s*|\\s+(?:to|в|на)\\s+'

function namesTheMove(words: string, from: string, to: string): boolean {
  return new RegExp(`(?<![\\p{L}\\d])${from}(?:${MOVE_JOINER})${to}(?![\\p{L}\\d])`, 'iu').test(words)
}

function withoutOwnerMoves(decisions: DecisionsPort, cardId: number, downgrades: readonly string[], previous: readonly string[], next: readonly string[]): string[] {
  const previousIds = new Set(previous.map(witness => witnessIdIn(previous, witness)))
  const added = next.map(witness => witnessIdIn(next, witness)).filter(id => !previousIds.has(id))
  const words = writtenByTheOwner(decisions).filter(decision => decision.cards.includes(cardId)).map(decision => decision.words)
  return downgrades.filter(witness => !added.some(to => words.some(each => namesTheMove(each, witnessIdIn(previous, witness), to))))
}

function admittedDraft(file: string, text: string | undefined): DraftCard | null {
  if (text === undefined)
    return null
  const parsed = parseParkingFile(file, text)
  return parsed.kind === 'refused' ? null : draftOf(parsed.parked)
}

function standingReplacementAllowed(decisions: DecisionsPort, cardId: number): boolean {
  return writtenByTheOwner(decisions)
    .some(decision => (decision.cards.length === 0 || decision.cards.includes(cardId)) && decision.words.startsWith(EQUIVALENT_REPLACEMENT_ALLOWANCE))
}

function phraseNamesCard(line: string, phrase: string, cardId: number): boolean {
  return line.split(phrase).slice(1).some(rest => ALLOWED_CARDS.exec(rest)?.[0].split(CARD_SEPARATOR).includes(`#${cardId}`) ?? false)
}

function sameCardLine(recorded: string, line: string): boolean {
  const parsed = parseCard(line)
  const wanted = parsed.kind === 'card' ? cardLine(parsed.card) : line
  const recordedCard = parseCard(recorded)
  return recordedCard.kind === 'card' && cardLine(recordedCard.card) === wanted
}

function recordedConfirmation(recorded: RecordedIntake, card: SlicedCard, autoConfirm: boolean): Confirmation {
  const { confirmation } = recorded
  return isConfirmation(confirmation) ? confirmation : confirmationOf(withoutNotes(card), autoConfirm)
}

function recordedSource(recorded: RecordedIntake): string | undefined {
  return typeof recorded.source === 'string' ? recorded.source : undefined
}

function admittedAt(recorded: RecordedIntake, now: () => Date): Date {
  return typeof recorded.ts === 'string' && !Number.isNaN(Date.parse(recorded.ts)) ? new Date(recorded.ts) : now()
}

function sameBody(recorded: unknown, text: string): boolean {
  return recorded === bodySha(text) || recorded === bodyShaWithoutTouches(text)
}

function parkedFilesUnder(root: string): string[] {
  return parkingTree(root).flatMap(dir => readdirSync(dir, { withFileTypes: true }).filter(entry => !entry.isDirectory()).map(entry => entry.name))
}

function parkedBeside(file: string, root: string): string[] {
  const parking = path.dirname(file)
  if (!isWithin(root, parking))
    return existsSync(parking) ? readdirSync(parking) : []
  return parkedFilesUnder(root)
}

function admitConfirmation(card: SlicedCard, autoConfirm: boolean): Confirmation {
  if (!autoConfirm && needsPersonAtAdmit(card))
    return tokenConfirmation()
  return confirmationOf(withoutNotes(card), autoConfirm)
}

export interface JournalledIntake extends RecordedIntake {
  event?: unknown
}

function journalledEvent(admissions: CardAdmissionsPort, card: SlicedCard): number | null {
  const latest: JournalledIntake | null = admissions(card.id)
  return latest !== null && sameCardLine(latest.card, card.line) && sameBody(latest.bodySha, card.text) && typeof latest.event === 'number' ? latest.event : null
}

function lostWrite(cardId: number): string {
  return `#${cardId} is not admitted: after the write the journal holds no ${CARD_ADMITTED} with this card and text; read the journal and run --admit again`
}

function busBodyOf(options: AdmitOptions): string | null {
  return options.body ?? (existsSync(options.file) ? null : options.admissions?.(Number(path.basename(options.file, '.md')))?.text ?? null)
}

function liveCardsBeside(cardId: number, cards: BusCardStates | undefined, admissions: CardAdmissionsPort | undefined): LiveCard[] {
  return openCardTextsBeside(cardId, cards, admissions).flatMap((other) => {
    const header = parseCard(other.split('\n')[0]!.slice(CARD_HEADER.length))
    const live = header.kind === 'card' ? parseParkingFile(`${header.card.id}.md`, other) : null
    return live?.kind === 'parked' ? [{ id: live.parked.task.card.id, touches: live.parked.task.touches }] : []
  })
}

export function runAdmit(options: AdmitOptions, now: () => Date = () => new Date()): AdmitResult {
  let text: string
  let ownerMerges: string | null
  let published: string[] | undefined
  const busBody = busBodyOf(options)
  try {
    text = busBody ?? readFileSync(options.file, 'utf8')
    const ownerMergesFile = path.join(options.dir, OWNER_MERGES)
    ownerMerges = existsSync(ownerMergesFile) ? readFileSync(ownerMergesFile, 'utf8') : null
    const packageManifestFile = path.join(options.dir, PACKAGE_MANIFEST)
    published = existsSync(packageManifestFile) ? publishedRootsOf(readFileSync(packageManifestFile, 'utf8')) : undefined
  }
  catch (error) {
    return { status: 'refused', why: error instanceof Error ? error.message : String(error) }
  }
  const file = path.basename(options.file)
  const parsed = parseParkingFile(file, text)
  if (parsed.kind === 'refused')
    return { status: 'refused', why: parsed.reason }
  const { card } = parsed.parked.task
  const recorded: RecordedIntake | null = options.admissions?.(card.id) ?? null
  if (options.priorityEdited !== true)
    text = withKeptPriority(text, recorded?.text)
  const listed = parseCard(card.line, readMilestones(options.dir))
  if (listed.kind === 'refused')
    return { status: 'refused', why: listed.reason }
  const draft = draftOf(parsed.parked)
  const large = largeCardRefusal(`#${card.id}`, card.size, noteOf(draft.task, WHOLE_PREFIX)[0])
  if (large !== null)
    return { status: 'refused', why: large }
  const invalidPatterns = invalidTestPatterns([draft])
  if (invalidPatterns.length > 0)
    return { status: 'invalidTestPattern', reasons: invalidPatterns }
  const repository = new DirectoryFacts(options.dir, process.env.PATH ?? '')
  const head = options.cardHead?.(card.id) ?? null
  const nonPaths = [...nonPathTouchRefusals([draft], repository), ...deadFilterRefusals([draft], nameFilterTree(repository, head, createdPaths(draft.creates)), head !== null)]
  if (nonPaths.length > 0)
    return { status: 'refused', why: nonPaths.join('; ') }
  const cards = options.cardStates?.()
  const parked = new Set(parkedNumbers(parkedBeside(options.file, options.parkingRoot ?? defaultParking())))
  const ended = endedCards(cards)
  const settled = settleTouches({ touches: draft.touches, creates: createdPaths(draft.creates), body: parsed.parked.task.body, text }, repository, liveCardsBeside(card.id, cards, options.admissions))
  const cut = recorded === null ? seamRefusal(card.id, settled) : null
  if (cut !== null)
    return { status: 'refused', why: cut }
  const [found] = checkDraft([{ ...draft, touches: settled.touches }], [card.id], {
    taken: new Set(),
    parked: knownCards(parked, cards, options.admissions),
    done: ended,
    merged: ended,
    repository,
    ...(ownerMerges === null ? {} : { ownerMerges: ownerPathsOf(ownerMerges) }),
    ...(published === undefined ? {} : { published }),
  }) as [CheckedCard]
  const checked: CheckedCard = { ...found, corrections: [...settled.widened, ...found.corrections, ...settled.shared] }
  const masks = sharedCodeMaskRefusals(checked.touches, createdPaths(checked.creates), readContourMap(options.contourMap ?? defaultContourMap()))
  if (masks.length > 0)
    return { status: 'sharedCodeMask', reasons: masks }
  const unreachable = unreachableCreatesRefusal(options.dir, card.id, checked.touches, checked.creates)
  if (unreachable !== null)
    return { status: 'refused', why: unreachable }
  const neverMerging = neverMergingDepends(card.id, ids(checked.depends), recorded, cards, options.admissions)
  if (neverMerging !== null)
    return { status: 'refused', why: neverMerging }
  const cycle = waitCycle(card.id, newlyBound(ids(checked.depends), recorded), options.cardWaits)
  if (cycle !== null)
    return { status: 'refused', why: cycle }
  const line = admittedLine(card, checked)
  const admitted: SlicedCard = {
    id: card.id,
    file,
    line,
    who: parsed.parked.who,
    seam: [],
    risk: [],
    slices: [],
    unclear: checked.unclear,
    corrections: checked.corrections,
    text: admittedText(options.writeRuns === true ? withRunsLine(text, checked.runs ?? []) : text, CARD_HEADER, line, checked),
  }
  const source: AdmitSource = options.source ?? (recorded === null ? ADMIT_SOURCE : AMEND_SOURCE)
  const base = { file: options.file, card: admitted, autoConfirm: options.autoConfirm, source, inBus: options.events !== undefined, event: null, windowShard: windowShard() }
  const inJournal = (status: 'admitted' | 'alreadyAdmitted'): AdmitResult => {
    if (options.events === undefined || options.admissions === undefined)
      return { ...base, status }
    const event = journalledEvent(options.admissions, admitted)
    return event === null ? { status: 'refused', why: lostWrite(card.id) } : { ...base, status, event }
  }
  if (options.source === undefined && recorded !== null && sameCardLine(recorded.card, line) && sameBody(recorded.bodySha, admitted.text) && sameHeader(recorded.text, admitted.text, CARD_HEADER) && priorityLineOf(recorded.text ?? '') === priorityLineOf(admitted.text)) {
    if (!options.dryRun)
      options.events?.(admittedRecord(admitted, recordedConfirmation(recorded, admitted, options.autoConfirm), admittedAt(recorded, now), recordedSource(recorded)))
    return inJournal('alreadyAdmitted')
  }
  const open = recorded === null ? [...new Set([...noteOf(draft.task, UNCLEAR_PREFIX), ...checked.unclear.map(({ field, reason }) => `${field} — ${reason}`)])] : []
  if (open.length > 0)
    return { status: 'openChoices', file: options.file, card: admitted, open, wait: options.dryRun ? null : askOpenChoices([`#${card.id} ${card.name}`], open, options.events) }
  const reparsed = parseParkingFile(file, admitted.text)
  if (reparsed.kind === 'refused')
    return { status: 'refused', why: reparsed.reason }
  const waitingOn = source === ADMIT_SOURCE ? unmergedKnown(checked.depends, parked, cards, ended) : []
  if (waitingOn.length > 0 && !options.autoConfirm && needsPersonAtAdmit(admitted)) {
    if (!options.dryRun)
      options.events?.(waitingEvent(card.id, waitingOn, now()))
    return { status: 'waiting', file: options.file, card: admitted, waitingOn, inBus: base.inBus, dryRun: options.dryRun }
  }
  const decisions = options.decisions ?? NO_DECISIONS
  const [previous, next] = [recorded?.text === undefined ? [] : witnessesOf(recorded.text), witnessesOf(admitted.text)]
  const lowered = unreplacedFieldDowngrades(witnessDowngrades(previous, next), previous, next)
  const unreplaced = lowered.length > 0 && standingReplacementAllowed(decisions, card.id) ? unreplacedDowngrades(lowered, previous, next) : lowered
  const scope: BaseScope = { dir: options.dir, card: { touches: checked.touches, creates: createdPaths(checked.creates) }, createdAreTheChange: unreplaced.length > 0 && createdPathsAreTheChange(decisions) }
  const unrefined = unreplaced.length > 0 ? withoutRefinements(unreplaced, previous, next, scope) : unreplaced
  const unmoved = unrefined.length > 0 ? withoutOwnerMoves(decisions, card.id, unrefined, previous, next) : unrefined
  const untransferredDowngrades = unmoved.length > 0 && witnessTransferIsNoDowngrade(decisions) ? untransferred(unmoved, recorded?.text ?? '', openCardTextsBeside(card.id, cards, options.admissions).flatMap(other => witnessFieldsOf(other) ?? [])) : unmoved
  const downgrades = untransferredDowngrades.length > 0 ? withoutDead(untransferredDowngrades, recorded?.witnessRecords ?? [], admittedDraft(file, recorded?.text), repository) : untransferredDowngrades
  const held = downgrades.filter(witness => !ownerAllowed(decisions, card.id, [witness], previous))
  if (held.length > 0) {
    const actionOf = (witness: string): string => downgradeAction(card.id, witness, previous)
    const asked = held.filter(witness => !ownerKeptTheWitness(writtenByTheOwner(decisions), card.id, actionOf(witness)))
    if (!options.dryRun && asked.length > 0)
      options.events?.(downgradeEvent(card.id, asked, asked.map(actionOf), asked.map(witness => downgradeQuestion(card.id, loweredWitness(witness, previous, next, scope))), bodySha(admitted.text), now()))
    return { status: 'ownerWait', file: options.file, card: admitted, downgrades, actions: held.map(actionOf), asked: asked.map(actionOf), command: downgradeCommand(card.id, held, previous), inBus: base.inBus, dryRun: options.dryRun }
  }
  if (options.dryRun)
    return { ...base, status: 'dryRun' }
  const token = confirmationToken([admitted])
  if (!options.autoConfirm && needsPersonAtAdmit(admitted) && options.confirm !== token) {
    options.events?.(heldEvent(admitted, token, now()))
    return { status: 'awaiting', file: options.file, card: admitted, token, stale: options.confirm !== undefined }
  }
  const closed = closedPathRefusals([admitted], options.admissions)
  if (closed.length > 0)
    return { status: 'refused', why: closed.join('; ') }
  const notRedOnTheBase = baseWitnessRefusal([admitted], options.admissions, options.dir, recorded?.text)
  if (notRedOnTheBase !== null)
    return { status: 'refused', why: notRedOnTheBase }
  if (busBody === null && options.events === undefined && admitted.text !== text)
    writeFileSync(options.file, admitted.text)
  recordIntake([admittedRecord(admitted, admitConfirmation(admitted, options.autoConfirm), now(), source)], options.events)
  const result = inJournal('admitted')
  if (result.status === 'admitted' && waitingOn.length > 0)
    options.events?.(waitingEvent(card.id, waitingOn, now()))
  if (result.status === 'admitted')
    recordIntake(windowEvent(admitted, now()), options.events)
  return result
}

function printJournalledEvent(ui: Ui, event: number | null): void {
  if (event !== null)
    ui.line(ui.theme.dim(`  ${ui.lore.intakeAdmittedEvent(event)}`))
}

function waitAfterADowngrade({ asked, inBus }: { asked: readonly string[], inBus: boolean }): 'open' | 'kept' | 'noBus' {
  if (asked.length === 0)
    return 'kept'
  return inBus ? 'open' : 'noBus'
}

export function printAdmit(ui: Ui, result: AdmitResult): number {
  if (result.status === 'refused') {
    ui.flatline(ui.lore.intakeRefusedUnreadable(result.why))
    return INTAKE_EXIT.refused
  }
  if (result.status === 'invalidTestPattern' || result.status === 'sharedCodeMask') {
    ui.flatline(REFUSED_WITH_REASONS[result.status](ui.lore))
    for (const reason of result.reasons)
      ui.line(`  - ${reason}`)
    return INTAKE_EXIT.refused
  }
  if (result.status === 'openChoices')
    return printOpenChoices(ui, result.open, result.wait)
  const { card } = result
  if (result.status === 'waiting') {
    const depends = result.waitingOn.map(id => `#${id}`).join(', ')
    ui.line(result.dryRun ? ui.lore.intakeAdmitWaitingDryRun(result.file, card.line, depends) : ui.lore.intakeAdmitWaiting(result.file, card.line, depends, result.inBus))
    return INTAKE_EXIT.waiting
  }
  if (result.status === 'ownerWait') {
    ui.line(result.dryRun ? ui.lore.intakeAdmitDowngradeDryRun(result.file, card.line, result.downgrades.length, result.asked.length > 0) : ui.lore.intakeAdmitDowngrade(result.file, card.line, result.downgrades.length, waitAfterADowngrade(result)))
    for (const action of result.actions)
      ui.line(`  - ${ui.lore.intakeAdmitDowngradeAction(card.id, action, result.inBus && !result.dryRun && result.asked.includes(action))}`)
    ui.line(`  ${result.command}`)
    return INTAKE_EXIT.waiting
  }
  if (result.status === 'alreadyAdmitted') {
    ui.ok(ui.lore.intakeAlreadyAdmitted(result.file, card.line, result.inBus))
    printJournalledEvent(ui, result.event)
    return INTAKE_EXIT.alreadyAdmitted
  }
  if (result.status === 'awaiting' && result.stale)
    ui.flatline(ui.lore.intakeConfirmStale)
  if (result.status === 'dryRun')
    ui.line(card.text)
  else if (result.status === 'awaiting')
    ui.line(ui.lore.intakeAwaitingCard(card.line))
  else if (result.source === AMEND_SOURCE)
    ui.ok(ui.lore.intakeAmended(result.file, card.line, result.inBus))
  else
    ui.ok(ui.lore.intakeAdmitted(result.file, card.line, result.inBus))
  if (result.status === 'admitted')
    printJournalledEvent(ui, result.event)
  if (result.status !== 'dryRun') {
    for (const correction of card.corrections)
      ui.line(ui.theme.dim(`  ${ui.lore.intakeCorrected(correctionText(correction))}`))
  }
  if (card.corrections.length > 0 && result.status === 'admitted')
    ui.line(ui.theme.dim(`  ${ui.lore.intakeConfirmed(card.corrections.length, result.autoConfirm, result.inBus, result.windowShard)}`))
  if (card.unclear.length > 0)
    ui.line(ui.theme.dim(`  ${ui.lore.intakeAdmitUnclear(card.unclear.length)}`))
  if (result.status === 'dryRun')
    ui.line(ui.lore.intakeAdmitDryRun(result.file))
  if (result.status === 'awaiting')
    ui.line(ui.lore.intakeAdmitAwaiting(result.file, result.token))
  return INTAKE_EXIT[result.status]
}
