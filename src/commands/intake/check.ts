import type { FollowingRow } from '../../../scripts/policy/touch-scope.js'
import type { Kind } from '../../card/grammar.js'
import type { RiskLevel } from '../../card/risk.js'
import type { AdmittedReach } from '../../card/witness-fields.js'
import type { EntryPoint } from '../../detect/entry-points.js'
import type { DraftCard, DraftPlan, UnclearField } from './draft.js'
import type { RepositoryFacts } from './facts.js'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { BUS_CORE, GENERATED_FILES, RATCHET_FILE } from '../../../scripts/core/factory-paths.js'
import { constructCommand, movingRefRefusal } from '../../../scripts/core/owner-commands.js'
import { boundaryRowsOf, CHANGESET_COMPANION, createdPaths, entryCovers, entryUnder, FACTORY_CONCEPT_FOLDER, FOLLOWING_TABLE, isTestScope, OWNER_MERGES, parseCreatesEntry, placementGraphOfConcepts, placementGrowth, PREFIX_SUFFIX, scopePath, under, withinTouches } from '../../../scripts/policy/touch-scope.js'
import { CONTOURS, COVERING_REASON, decisionsOf, KINDS, runsOf } from '../../card/grammar.js'
import { parseParkingFile } from '../../card/parking.js'
import { RISK_LEVELS, riskOf, riskReading, touchedOrCreated } from '../../card/risk.js'
import { touchError } from '../../card/task-file.js'
import { visualLineOf, withVisualLine } from '../../card/visual-only.js'
import { admittedReachOf as admittedReachWith, FACTORY_TWIN, isChangeWitness, unjudgedCommand } from '../../card/witness-fields.js'
import { detectEntryPoints, entryPointKindOf, importReach, isProductSource, packageDirOf } from '../../detect/entry-points.js'
import { declaredVisual } from '../../manifest.js'
import { globToRegExp } from '../../model/glob.js'
import { bashSyntaxProblem } from './bash-syntax.js'
import { commandArguments, commandWord, HOME_REFERENCE, namesATest, pathsNamedBy, TEST_NAME_ARGUMENT } from './command-word.js'
import { isWithin } from './parking-tree.js'

export const DEFAULT_CONTOUR = 'cheap'
const LADDER_CONTOUR = 'ladder'
const LADDER_PREFIX = 'ladder: '
const OWNER_LADDER_WORD = /^ladder: owner [^\s—][^—]*— ?\S/
export const LADDER_GRAMMAR = `a line '${LADDER_PREFIX}owner <where the owner gave the word on this card> — <how many cheap failures and which, or why cheap does not give the proof>' in the card text`
export const CONTOUR_NOT_FROM_RISK = 'the risk table sets the review depth and who merges, never the contour'
export const CARD_REFERENCE = /^#(\d+)$/
const BACKTICKED = /`([^`]+)`/g
const PROSE_STEP = /→|->|\b(?:PR body|by hand|manually)\b/i
const DEVICE_ROOT = '/dev/'
const INFORMATION_FLAGS = new Set(['-v', '-V', '--version', '-h', '--help'])
const TREE_READING_COMMANDS = new Set(['pnpm', 'npm', 'npx', 'yarn', 'node', 'git', 'vitest', 'tsx', 'tsc', 'eslint'])
const IMPLEMENT_KIND = 'implement'
const FIELD_ORDER = ['number', 'contour', 'decision', 'touches', 'creates', 'depends', 'blocks']

const HARNESS_MEMBERSHIP_TEST = 'tests/harness-membership.test.ts'
const TESTS_ROOT = 'tests'
const SOURCE_MODULE = /^src\/(.+)\.ts$/

const OWNER_KINDS_HEADER = '| kind |'
const OWNER_BY_RISK_HEADER = '| by risk |'
const OWNER_DECISION = 'owner'
const AUTO_DECISION = 'auto'
const OWNER_RISK = 'R1'
export const NO_OWNER_PATH = `no touch meets an owner path of ${OWNER_MERGES}`
const UNDER_PREFIX = 'x'

export const PACKAGE_MANIFEST = 'package.json'
const SOURCE_OF_BUILT_ROOT: Readonly<Record<string, string>> = { dist: 'src' }

export interface CompanionRow {
  kind: string
  keptBy: string
  touched: (entry: string, published: readonly string[]) => boolean
  companions: (entry: string, touches: readonly string[], repository: RepositoryFacts) => string[]
}

function testBeside(entry: string, touches: readonly string[], repository: RepositoryFacts): string[] {
  if (touches.some(touch => entryUnder(touch, TESTS_ROOT)))
    return []
  const module = SOURCE_MODULE.exec(entry)?.[1]
  const mirrored = `${TESTS_ROOT}/${module}.test.ts`
  return [module !== undefined && repository.exists(mirrored) ? mirrored : `${TESTS_ROOT}${PREFIX_SUFFIX}`]
}

export const COMPANION_REASON = 'every change of this kind carries it: the companion table in src/commands/intake/check.ts'

export const COMPANION_TABLE: readonly (CompanionRow | FollowingRow)[] = [
  { kind: 'the scripts manifest', keptBy: HARNESS_MEMBERSHIP_TEST, touched: entry => entry === 'package.json', companions: () => ['CONTRIBUTING.md', HARNESS_MEMBERSHIP_TEST] },
  { kind: 'the command definitions', keptBy: 'tests/readme-commands.test.ts', touched: entry => entry === 'src/program.ts', companions: () => ['README.md', 'docs/cli.md', `docs/guide${PREFIX_SUFFIX}`] },
  { kind: 'published code', keptBy: '.changeset/config.json', touched: (entry, published) => published.some(root => entryUnder(entry, SOURCE_OF_BUILT_ROOT[root] ?? root)), companions: () => [CHANGESET_COMPANION] },
  { kind: 'source code', keptBy: TESTS_ROOT, touched: entry => entryUnder(entry, 'src'), companions: testBeside },
  ...FOLLOWING_TABLE,
]
export const FOLLOWING_REASON = 'a test or a generated file off the guarded paths, a generated twin of a touched file, a composition record and its document whose node the touches reach, or a changeset the card adds, follows the touches: the companion table in src/commands/intake/check.ts'

export function cardRiskOf(cardId: number, card: string | null): RiskLevel | null {
  const parsed = card === null ? null : parseParkingFile(`${cardId}.md`, card)
  if (parsed?.kind !== 'parked')
    return null
  const reached = touchedOrCreated(parsed.parked.task.touches, createdPaths(parsed.parked.creates))
  return reached.length === 0 ? null : riskReading(reached, false).level
}

export function admittedReachOf(cardId: number, cardBody: string | null): AdmittedReach {
  return admittedReachWith(cardId, cardBody, runsOf)
}

const MAX_LISTED_TESTS_PER_DIRECTORY = 6
export type { AdmittedReach } from '../../card/witness-fields.js'

export interface Correction {
  field: string
  was: string
  now: string
  reason: string
}

export interface CheckedCard extends DraftCard {
  corrections: Correction[]
  covering: string[]
}

export interface CheckFacts {
  taken: ReadonlySet<number>
  parked: ReadonlySet<number>
  done: ReadonlySet<string>
  merged: ReadonlySet<string>
  repository: RepositoryFacts
  ownerMerges?: OwnerPaths
  published?: readonly string[]
}

export function publishedRootsOf(packageManifestText: string): string[] | undefined {
  let files: unknown
  try {
    files = (JSON.parse(packageManifestText) as { files?: unknown } | null)?.files
  }
  catch {
    return undefined
  }
  if (!Array.isArray(files))
    return undefined
  return files.filter((file): file is string => typeof file === 'string').map(file => file.replace(/^\.\//, '').replace(/\/+$/, ''))
}

export interface OwnerByRisk {
  level: string
  globs: string[]
}

export interface OwnerPaths {
  globs: string[]
  byRisk: OwnerByRisk[]
}

function tableCells(text: string, headerStart: string): string[][] {
  const lines = text.split('\n').map(line => line.trim())
  const header = lines.findIndex(line => line.startsWith(headerStart))
  if (header === -1)
    return []
  const rows = lines.slice(header + 2)
  const end = rows.findIndex(line => !line.startsWith('|'))
  return (end === -1 ? rows : rows.slice(0, end)).map(row => row.split('|').slice(1, -1).map(cell => cell.trim()))
}

const TABLE_ROW = /^\s*\|/
const TABLE_RULE = /^\s*\|[\s:|-]+\|\s*$/
export const SLICE_TABLE_SHAPE = 'a markdown table whose first column names each item: a header row \'| item | what it changes |\', a rule row \'|---|---|\', then one row per item, \'| <item id> | <what the item changes> |\''

export function sliceTableItems(text: string): string[] {
  const lines = text.split('\n')
  return lines.flatMap((line, at) => {
    if (!TABLE_ROW.test(line) || TABLE_RULE.test(line) || TABLE_RULE.test(lines[at + 1] ?? ''))
      return []
    const first = line.split('|')[1]?.trim() ?? ''
    return first === '' ? [] : [first]
  })
}

function globsIn(cell: string | undefined): string[] {
  return [...(cell ?? '').matchAll(BACKTICKED)].map(match => match[1]!)
}

export function ownerPathsOf(ownerMergesText: string): OwnerPaths {
  return {
    globs: tableCells(ownerMergesText, OWNER_KINDS_HEADER).flatMap(cells => globsIn(cells[1])),
    byRisk: tableCells(ownerMergesText, OWNER_BY_RISK_HEADER).map(cells => ({ level: cells[0] ?? '', globs: globsIn(cells[1]) })),
  }
}

function reachesLevel(touches: readonly string[], level: string): boolean {
  const at = RISK_LEVELS.findIndex(candidate => candidate === level)
  return at !== -1 && touches.some(touch => RISK_LEVELS.indexOf(riskOf(touch).level) <= at)
}

function meets(touch: string, glob: string): boolean {
  const pattern = globToRegExp(glob)
  if (!touch.endsWith(PREFIX_SUFFIX))
    return pattern.test(touch)
  const scope = scopePath(touch)
  return glob.split('*')[0]!.startsWith(`${scope}/`) || pattern.test(`${scope}/${UNDER_PREFIX}`)
}

function heldBy(touches: readonly string[], globs: readonly string[]): { touch: string, glob: string } | undefined {
  for (const touch of touches) {
    const glob = globs.find(candidate => meets(touch, candidate))
    if (glob !== undefined)
      return { touch, glob }
  }
  return undefined
}

function ownerHold(touches: readonly string[], owner: OwnerPaths): { touch: string, glob: string, level?: string } | undefined {
  const byKind = heldBy(touches, owner.globs)
  if (byKind !== undefined)
    return byKind
  for (const row of owner.byRisk.filter(entry => reachesLevel(touches, entry.level))) {
    const byRisk = heldBy(touches, row.globs)
    if (byRisk !== undefined)
      return { ...byRisk, level: row.level }
  }
  return undefined
}

export function correctionText(correction: Correction): string {
  return `${correction.field} — ${correction.was} → ${correction.now} — ${correction.reason}`
}

function includes(values: readonly string[], value: string): boolean {
  return values.includes(value)
}

const NUMBERS_ASSIGNED = `numbers are assigned by ${constructCommand('intake')}`

function numberCorrection(card: DraftCard, assigned: number, facts: CheckFacts): Correction[] {
  const named = card.number
  if (named === undefined || named === assigned)
    return []
  const reason = facts.taken.has(named)
    ? `#${named} is taken by a pull request or issue listed in --taken; ${NUMBERS_ASSIGNED}`
    : facts.parked.has(named)
      ? `#${named} is taken by the parked card ${named}.md; ${NUMBERS_ASSIGNED}`
      : `${NUMBERS_ASSIGNED}, the next free after every number taken; a named number is never used`
  return [{ field: 'number', was: `#${named}`, now: `#${assigned}`, reason }]
}

function ownerSentToLadder(task: string): boolean {
  return task.split('\n').some(line => OWNER_LADDER_WORD.test(line.trim()))
}

function contourCorrection(card: DraftCard): Correction[] {
  if (card.contour === undefined)
    return []
  if (!includes(CONTOURS, card.contour))
    return [{ field: 'contour', was: card.contour, now: DEFAULT_CONTOUR, reason: `'${card.contour}' is not one of ${CONTOURS.join(', ')}; every card is ${DEFAULT_CONTOUR} unless the owner sends it to the ladder` }]
  if (card.contour !== LADDER_CONTOUR || ownerSentToLadder(card.task))
    return []
  return [{ field: 'contour', was: LADDER_CONTOUR, now: DEFAULT_CONTOUR, reason: `ladder is refused without the owner's word on this card and a reason written in it, ${LADDER_GRAMMAR}; ${CONTOUR_NOT_FROM_RISK}` }]
}

function ownerReason(touches: readonly string[], owner: OwnerPaths): string | undefined {
  const hold = ownerHold(touches, owner)
  if (hold !== undefined)
    return `${hold.touch} meets ${hold.glob} of ${OWNER_MERGES}${hold.level === undefined ? '' : `, owner by risk ${hold.level}`}`
  const critical = touches.map(riskOf).find(reading => reading.level === OWNER_RISK)
  return critical === undefined ? undefined : `${critical.touch} is risk ${OWNER_RISK}, ${critical.why}`
}

function derivedDecision(decision: string, touches: readonly string[], owner: OwnerPaths): Correction[] {
  if (decision === OWNER_DECISION)
    return []
  const reason = ownerReason(touches, owner)
  if (reason === undefined)
    return decision === AUTO_DECISION ? [] : [{ field: 'decision', was: decision, now: AUTO_DECISION, reason: NO_OWNER_PATH }]
  return [{ field: 'decision', was: decision, now: OWNER_DECISION, reason }]
}

function unstatedDecision(card: DraftCard, touches: readonly string[], owner: OwnerPaths | undefined): string | undefined {
  if (card.decision !== undefined || owner === undefined || !includes(KINDS, card.kind) || !includes(decisionsOf(card.kind as Kind), OWNER_DECISION))
    return undefined
  return ownerReason(touches, owner) === undefined ? AUTO_DECISION : OWNER_DECISION
}

function decisionCorrection(card: DraftCard, touches: readonly string[], owner: OwnerPaths | undefined): Correction[] {
  if (card.decision === undefined || !includes(KINDS, card.kind))
    return []
  const decisions: readonly string[] = decisionsOf(card.kind as Kind)
  if (owner !== undefined && includes(decisions, OWNER_DECISION))
    return derivedDecision(card.decision, touches, owner)
  if (includes(decisions, card.decision))
    return []
  return [{ field: 'decision', was: card.decision, now: decisions[0]!, reason: `kind ${card.kind} takes decision ${decisions.join(' or ')}, not ${card.decision}` }]
}

function candidatesText(candidates: readonly string[]): string {
  return candidates.length === 0 ? 'no path is' : `${candidates.length} paths: ${candidates.join(', ')} are`
}

interface Touched {
  touches: string[]
  corrections: Correction[]
  unclear: UnclearField[]
}

const ROUTE_TOUCH = /^\//
const PACKAGE_TOUCH = /^@/
const HOST_TOUCH = /^(?:localhost|(?:[a-z0-9-]+\.)+(?:ai|app|cloud|co|com|dev|edu|gov|info|io|net|org|ru))(?::\d+)?(?:\/|$)/

function nonPathShape(entry: string, repository: RepositoryFacts, created: readonly string[]): string | null {
  if (ROUTE_TOUCH.test(entry))
    return 'a route'
  if (withinTouches(entry, created) || repository.exists(scopePath(entry)))
    return null
  if (PACKAGE_TOUCH.test(entry))
    return 'a package name'
  return HOST_TOUCH.test(entry) ? 'a host' : null
}

export function nonPathTouchRefusals(cards: readonly DraftCard[], repository: RepositoryFacts): string[] {
  return cards.flatMap((card) => {
    const created = createdPaths(card.creates)
    return [...card.touches.flatMap((entry) => {
      const shape = nonPathShape(entry, repository, created)
      return shape === null ? [] : [`${card.name}: touches entry '${entry}' reads as ${shape}, not a repository path; touches hold only paths from the repository root, and a path the change makes is listed under creates`]
    }), ...placementRefusals(card, repository)]
  })
}

export { COVERING_REASON, FACTORY_TWIN, isChangeWitness, unjudgedCommand }
export const FACTORY_TWIN_SOURCE = 'scripts/contract/factory/*.ts'
export const FACTORY_TWIN_REASON = `${FACTORY_TWIN} is a generated twin: its source is ${FACTORY_TWIN_SOURCE}, the session neither reads nor edits it, and the bus rebuilds it with pnpm ${GENERATED_FILES.factory.rebuild.join(' ')} and commits it with the sources that changed it`

export const PROBE_REPORT_HOME = '~/.construct/probes'
const PROBE_KIND = 'probe'
export const HOME_PATH_REASON = `a path under the home directory is outside the repository the card's tree is cut from; only a ${PROBE_KIND} card declares one, its report under ${PROBE_REPORT_HOME}${PREFIX_SUFFIX}`

function namesTheHome(entry: string): boolean {
  return HOME_REFERENCE.test(entry.trim())
}

export function isProbeReport(entry: string): boolean {
  const scope = scopePath(entry.trim())
  return under(scope, PROBE_REPORT_HOME) && scope !== PROBE_REPORT_HOME && !scope.split('/').some(segment => segment === '..' || segment === '.' || segment === '')
}

function homePathUnclear(card: DraftCard, entry: string, field: 'touches' | 'creates'): UnclearField[] {
  return card.kind === PROBE_KIND && isProbeReport(entry) ? [] : [{ field, reason: `'${entry.trim()}': ${HOME_PATH_REASON}` }]
}

function touchesChecked(card: DraftCard, repository: RepositoryFacts): Touched {
  const touched: Touched = { touches: [], corrections: [], unclear: [] }
  const creates = createdPaths(card.creates)
  for (const parsed of card.creates.map(parseCreatesEntry)) {
    if (parsed.kind === 'refused')
      touched.unclear.push({ field: 'creates', reason: parsed.reason })
    else if (namesTheHome(parsed.path) && !card.touches.includes(parsed.path))
      touched.unclear.push(...homePathUnclear(card, parsed.path, 'creates'))
  }
  for (const entry of card.touches) {
    if (entry === FACTORY_TWIN) {
      touched.corrections.push({ field: 'touches', was: entry, now: '(removed)', reason: FACTORY_TWIN_REASON })
      continue
    }
    if (namesTheHome(entry)) {
      touched.touches.push(entry)
      touched.unclear.push(...homePathUnclear(card, entry, 'touches'))
      continue
    }
    if (touchError(entry) !== null) {
      touched.touches.push(entry)
      continue
    }
    const created = withinTouches(entry, creates)
    const prefix = entry.endsWith(PREFIX_SUFFIX) ? PREFIX_SUFFIX : ''
    const scope = prefix === '' ? entry : entry.slice(0, -PREFIX_SUFFIX.length)
    if (repository.exists(scope)) {
      touched.touches.push(entry)
      if (creates.includes(entry))
        touched.corrections.push({ field: 'creates', was: entry, now: '(exists, not new)', reason: `${entry} already exists` })
      continue
    }
    const segment = scope.slice(scope.lastIndexOf('/') + 1)
    const candidates = created ? [] : repository.pathsNamed(segment)
    if (candidates.length === 1) {
      touched.touches.push(`${candidates[0]}${prefix}`)
      touched.corrections.push({ field: 'touches', was: entry, now: `${candidates[0]}${prefix}`, reason: `'${scope}' does not exist; '${candidates[0]}' is the only path named '${segment}'` })
      continue
    }
    touched.touches.push(entry)
    if (!created)
      touched.unclear.push({ field: 'touches', reason: `'${scope}' does not exist and ${candidatesText(candidates)} named '${segment}'; list it under creates if the change makes it` })
  }
  return touched
}

function withCompanions<T extends Touched>(touched: T, runs: readonly string[], repository: RepositoryFacts, published: readonly string[]): T {
  const missing: string[] = []
  for (const row of COMPANION_TABLE) {
    if (!('companions' in row) || !repository.exists(row.keptBy))
      continue
    for (const entry of touched.touches.filter(touch => row.touched(touch, published))) {
      const touches = [...touched.touches, ...missing]
      for (const companion of row.companions(entry, [...touches, ...runs], repository)) {
        if (repository.exists(scopePath(companion)) && !touches.some(touch => entryCovers(touch, companion)))
          missing.push(companion)
      }
    }
  }
  return {
    ...touched,
    touches: [...touched.touches, ...missing],
    corrections: [...touched.corrections, ...missing.map(companion => ({ field: 'touches', was: '(absent)', now: companion, reason: COMPANION_REASON }))],
  }
}

function directoryOf(file: string): string {
  return file.slice(0, file.lastIndexOf('/'))
}

function listedCovering(tests: readonly string[]): string[] {
  const byDirectory = new Map<string, string[]>()
  for (const test of tests)
    byDirectory.set(directoryOf(test), [...(byDirectory.get(directoryOf(test)) ?? []), test])
  return [...byDirectory].flatMap(([directory, members]) => members.length > MAX_LISTED_TESTS_PER_DIRECTORY ? [`${directory}${PREFIX_SUFFIX}`] : members)
}

function coveringRuns(touches: readonly string[], repository: RepositoryFacts): string[] {
  return listedCovering(repository.testsCovering(touches).filter(test => !touches.some(touch => entryCovers(touch, test))))
}

interface Linked {
  kept: string[]
  corrections: Correction[]
  unclear: UnclearField[]
}

function referencesChecked(field: 'depends' | 'blocks', references: readonly string[], facts: CheckFacts): Linked {
  const linked: Linked = { kept: [], corrections: [], unclear: [] }
  for (const reference of references) {
    const id = CARD_REFERENCE.exec(reference)?.[1]
    if (id === undefined) {
      linked.kept.push(reference)
    }
    else if (facts.merged.has(id)) {
      linked.corrections.push({ field, was: reference, now: '(removed)', reason: 'already merged' })
    }
    else {
      linked.kept.push(reference)
      if (!facts.parked.has(Number(id)) && !facts.done.has(id))
        linked.unclear.push({ field, reason: `'${reference}' is neither a parked card, done nor merged in the journal` })
    }
  }
  return linked
}

function movingRefsUnclear(witness: string): UnclearField[] {
  return [...witness.matchAll(BACKTICKED)].flatMap(([, command]) => {
    const moving = movingRefRefusal([{ criterion: witness.trim(), command: command! }])
    return moving === null ? [] : [{ field: 'witnesses', reason: moving }]
  })
}

function bashSyntaxUnclear(witness: string): UnclearField[] {
  return [...witness.matchAll(BACKTICKED)].flatMap(([, command]) => {
    const problem = bashSyntaxProblem(command!)
    return problem === null ? [] : [{ field: 'witnesses', reason: `witness "${witness.trim()}" fails bash -n: ${problem}` }]
  })
}

function proseUnclear(witness: string): UnclearField[] {
  const step = PROSE_STEP.exec(witness.replace(BACKTICKED, ''))?.[0]
  return step === undefined ? [] : [{ field: 'witnesses', reason: `witness "${witness.trim()}" is written as prose: '${step}' is a step no command runs; a witness is a command and its exit` }]
}

function outsidePath(command: string): string | undefined {
  const word = commandWord(command)
  if (word !== undefined && HOME_REFERENCE.test(word))
    return word
  return commandArguments(command).find(token => HOME_REFERENCE.test(token) || (path.isAbsolute(token) && !token.startsWith(DEVICE_ROOT)))
}

function outsidePathsUnclear(commands: readonly string[], witness: string): UnclearField[] {
  return commands.flatMap((command) => {
    const outside = outsidePath(command)
    return outside === undefined ? [] : [{ field: 'witnesses', reason: `witness "${witness.trim()}" names ${outside}, a path outside the worktree the witness runs in; the tree under test cannot change it, so the witness cannot be red on the base` }]
  })
}

interface WitnessReach { repository: RepositoryFacts, created: readonly string[] }

function namedPaths(command: string, reach: WitnessReach): string[] {
  return pathsNamedBy(command, relative => reach.repository.exists(relative) || withinTouches(relative, reach.created))
}

function readsTheTree(command: string, reach: WitnessReach): boolean {
  const word = commandWord(command) ?? ''
  if (TREE_READING_COMMANDS.has(word)) {
    const named = commandArguments(command)
    return named.length === 0 || named.some(token => !INFORMATION_FLAGS.has(token))
  }
  return namedPaths(command, reach).length > 0
}

function headIndependentUnclear(commands: readonly string[], witness: string, reach: WitnessReach): UnclearField[] {
  return commands.some(command => readsTheTree(command, reach)) ? [] : [{ field: 'witnesses', reason: `witness "${witness.trim()}" reads nothing the tree under test can change; its result does not depend on the head` }]
}

function baseGreenUnclear(card: DraftCard, commands: readonly string[], witness: string, reach: WitnessReach): UnclearField[] {
  if (card.kind !== IMPLEMENT_KIND || !isChangeWitness(witness) || commands.some(command => namesATest(command) || namedPaths(command, reach).length > 0))
    return []
  return [{ field: 'witnesses', reason: `witness "${witness.trim()}" is to be red on the base, but it names no path of the repository or of the card's creates; a whole-tree command is green on a clean base, so the witness cannot be red on the base: name the file the change makes red, or list it under creates` }]
}

function witnessCommands(witness: string): string[] {
  return [...witness.matchAll(BACKTICKED)].map(match => match[1]!).filter(command => (commandWord(command) ?? '') !== '')
}

function unresolvedWords(commands: readonly string[], repository: RepositoryFacts): string[] {
  return [...new Set(commands.map(command => commandWord(command)!))].filter(word => !repository.commandResolves(word))
}

function neverRedOnTheBaseUnclear(card: DraftCard, commands: readonly string[], witness: string, reach: WitnessReach, resolved: boolean): UnclearField[] {
  return [
    ...outsidePathsUnclear(commands, witness),
    ...(resolved ? headIndependentUnclear(commands, witness, reach) : []),
    ...baseGreenUnclear(card, commands, witness, reach),
  ]
}

export function cannotBeRedOnTheBase(card: DraftCard, witness: string, repository: RepositoryFacts): boolean {
  const commands = witnessCommands(witness)
  if (commands.length === 0)
    return false
  const reach: WitnessReach = { repository, created: createdPaths(card.creates) }
  return neverRedOnTheBaseUnclear(card, commands, witness, reach, unresolvedWords(commands, repository).length === 0).length > 0
}

function witnessesUnclear(card: DraftCard, repository: RepositoryFacts): UnclearField[] {
  const reach: WitnessReach = { repository, created: createdPaths(card.creates) }
  return card.witnesses.flatMap((witness) => {
    const commands = witnessCommands(witness)
    if (commands.length === 0)
      return [{ field: 'witnesses', reason: `'${witness.trim()}' names no command; a witness is run by a command` }]
    const unresolved = unresolvedWords(commands, repository)
    return [
      ...unresolved.map(word => ({ field: 'witnesses', reason: `'${word}' is not on PATH and is no file of the repository` })),
      ...movingRefsUnclear(witness),
      ...bashSyntaxUnclear(witness),
      ...proseUnclear(witness),
      ...neverRedOnTheBaseUnclear(card, commands, witness, reach, unresolved.length === 0),
      ...selectsNothingReasons(card, witness, repository).map(reason => ({ field: 'witnesses', reason })),
    ]
  })
}

function commandTestPatterns(command: string): string[] {
  return [...command.matchAll(TEST_NAME_ARGUMENT)].map(match => match[1] ?? match[2]?.replace(/\\([\\"$`])/g, '$1') ?? match[3]!)
}

const TEST_CALL = /(?<![\w.$])(describe|suite|it|test)((?:\.\w+)*)\s*\(\s*/g
const DYNAMIC_TEST_CALL = /\.(?:each|for)\b/
const TEST_FILE_ARGUMENT = /\.(?:test|spec)\.[cm]?[jt]sx?$/
const VITEST_WORD = /\bvitest\b/
const REGEX_OPENER = /(?:^|[(,=:[!&|?{};]|\breturn)\s*$/
const NAMED_FIXES = 8
const FULL_NAME_JOINER = ' > '

interface TestCall { name: string, suite: boolean, open: number, close: number }

function quotedEnd(text: string, at: number): number {
  let index = at + 1
  while (index < text.length && text[index] !== text[at])
    index += text[index] === '\\' ? 2 : 1
  return index < text.length ? index : -1
}

function closingParen(text: string, open: number): number {
  const after = (found: number, width: number): number => found < 0 ? text.length : found + width - 1
  let depth = 0
  for (let index = open; index < text.length; index++) {
    const [char, next] = [text[index]!, text[index + 1]]
    if (char === '/' && (next === '/' || next === '*'))
      index = next === '/' ? after(text.indexOf('\n', index), 1) : after(text.indexOf('*/', index + 2), 2)
    else if ('\'"`'.includes(char) || (char === '/' && REGEX_OPENER.test(text.slice(Math.max(0, index - 40), index))))
      index = after(quotedEnd(text, index), 1)
    else if (char === '(')
      depth++
    else if (char === ')' && --depth === 0)
      return index
  }
  return -1
}

function declaredTestCalls(text: string): TestCall[] | null {
  const calls = [...text.matchAll(TEST_CALL)].map((match) => {
    const [at, open] = [match.index + match[0].length, match.index + match[0].lastIndexOf('(')]
    const end = '\'"`'.includes(text[at] ?? '') ? quotedEnd(text, at) : -1
    const name = end === -1 || DYNAMIC_TEST_CALL.test(match[2]!) ? null : text.slice(at + 1, end)
    return name === null || name.includes('${') ? null : { name: name.replace(/\\(.)/g, '$1'), suite: ['describe', 'suite'].includes(match[1]!), open, close: closingParen(text, open) }
  })
  return calls.every(call => call !== null && call.close !== -1) ? calls as TestCall[] : null
}

function patternError(pattern: string): string | null {
  try {
    return new RegExp(pattern, '') && null
  }
  catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

const PATH_SHAPED_NAME = /(?:^|\/)[\w.-]+\.[cm]?[jt]sx?$/

function isTestName(pattern: string): boolean {
  const literal = pattern.replace(/\\(.)/g, '$1').trim()
  return literal !== '' && !PATH_SHAPED_NAME.test(literal)
}

function newTestOfTheHead(pattern: string, redOnTheBase: boolean): boolean {
  return redOnTheBase && isTestName(pattern)
}

function absentFilterFile(file: string, onTheHead: boolean): string {
  return onTheHead
    ? `${file} is not on the card's head; bring the file onto the card's branch, or name a test file the head holds`
    : `${file} is neither on the base nor in the card's creates; name a test file the base holds, or list it under creates`
}

function filterSelectsNothing(command: string, reach: WitnessReach, redOnTheBase: boolean, onTheHead: boolean): string | null {
  const patterns = commandTestPatterns(command)
  const files = commandArguments(command).filter(token => TEST_FILE_ARGUMENT.test(token)).map(token => token.replace(/^\.\//, ''))
  if (!VITEST_WORD.test(command) || patterns.length !== 1 || files.length !== 1 || patternError(patterns[0]!) !== null)
    return null
  const [pattern, file] = [patterns[0]!, files[0]!]
  if (!reach.repository.exists(file))
    return withinTouches(file, reach.created) ? null : absentFilterFile(file, onTheHead)
  const calls = declaredTestCalls(readerOf(reach.repository)?.(file) ?? '')
  if (calls === null || !calls.some(call => !call.suite))
    return null
  const fullNames = calls.filter(call => !call.suite).map(call => calls.filter(other => other.suite && other.open < call.open && call.open < other.close).concat(call).map(each => each.name).join(FULL_NAME_JOINER))
  const declared = [...new Set(calls.map(call => call.name))]
  return fullNames.some(name => new RegExp(pattern).test(name)) || newTestOfTheHead(pattern, redOnTheBase) ? null : `-t '${pattern}' matches no test name in ${file}; use a describe or test name the file declares: ${declared.slice(0, NAMED_FIXES).map(name => `'${name}'`).join(', ')}${declared.length > NAMED_FIXES ? ', …' : ''}`
}

export function selectsNothingReasons(card: DraftCard, witness: string, repository: RepositoryFacts, onTheHead = false): string[] {
  const reach: WitnessReach = { repository, created: createdPaths(card.creates) }
  return witnessCommands(witness).flatMap(command => filterSelectsNothing(command, reach, !onTheHead && isChangeWitness(witness), onTheHead) ?? []).map(why => `witness "${witness.trim()}" selects no test, so it is dead: ${why}`)
}

export function deadFilterRefusals(cards: readonly DraftCard[], repository: RepositoryFacts, onTheHead = false): string[] {
  return cards.flatMap(card => card.witnesses.flatMap(witness => selectsNothingReasons(card, witness, repository, onTheHead)).map(reason => `${card.name}: ${reason}`))
}

export function deadAtIntake(card: DraftCard, witness: string, repository: RepositoryFacts): boolean {
  return cannotBeRedOnTheBase(card, witness, repository) || selectsNothingReasons(card, witness, repository).length > 0
}

export function invalidTestPatterns(cards: readonly DraftCard[]): string[] {
  return cards.flatMap(card => card.witnesses.flatMap(witness => [...witness.matchAll(BACKTICKED)].flatMap(command => commandTestPatterns(command[1]!)).flatMap(pattern => patternError(pattern) ?? []).map(error => `${witness.trim()} — ${error}`)))
}

function runsUnclear(card: DraftCard): UnclearField[] {
  return (card.runs ?? []).filter(entry => !isTestScope(entry)).map(entry => ({ field: 'runs', reason: `'${entry}' is not a test or a tree of tests, so nothing runs it; name a test path or drop it` }))
}

type RecordReader = (relative: string) => string | null

function readerOf(repository: RepositoryFacts): RecordReader | undefined {
  const read = (repository as Partial<{ read: unknown }>).read
  return typeof read === 'function' ? relative => (read as RecordReader).call(repository, relative) : undefined
}

const WITNESS_FILE = /\.(?:test|spec)\.ts$/

function placementRecords(card: DraftCard, repository: RepositoryFacts) {
  const [read, listed] = [readerOf(repository), (repository as Partial<{ filesUnder: (directory: string) => string[] }>).filesUnder?.call(repository, FACTORY_CONCEPT_FOLDER) ?? []]
  const texts = card.imports === undefined || card.imports.length === 0 || read === undefined || listed.length === 0 ? [null] : [read(RATCHET_FILE.path), ...listed.map(file => read(file))]
  return texts.includes(null) ? null : { graph: placementGraphOfConcepts(Object.fromEntries(listed.map((file, at) => [path.posix.basename(file), texts[at + 1]!]))), recorded: boundaryRowsOf(texts[0]!) }
}

function placementUnclear(card: DraftCard, repository: RepositoryFacts): UnclearField[] {
  const records = placementRecords(card, repository)
  return records === null || (records.graph !== null && records.recorded !== null) ? [] : [{ field: 'touches', reason: `the imports of this card's placement cannot be measured: ${records.graph === null ? `${FACTORY_CONCEPT_FOLDER} holds no module graph` : `${RATCHET_FILE.path} is not a JSON object`}; a person places the card` }]
}

function nearestHome(graph: Parameters<typeof placementGrowth>[1], row: string, to: string): string {
  const from = row.slice(row.indexOf(':') + 1, row.indexOf('->'))
  const usable = graph.modules[from]?.may_use ?? []
  const beside = row.endsWith('->composition-root') ? Object.entries(graph.modules).filter(([name, held]) => usable.includes(name) && held.status !== 'tool' && held.owns.some(glob => path.posix.dirname(glob.replace(/\/\*\*$/, '/*')) === path.posix.dirname(to))).map(([name]) => name) : []
  return beside.length > 0 ? `a non-root module of the same owner as ${to} that ${from} may use: ${beside.join(', ')}` : `${from} itself${usable.length === 0 ? '' : ` or a module it may use (${usable.join(', ')})`}, or move the constant to a leaf`
}

export function placementRefusals(card: DraftCard, repository: RepositoryFacts): string[] {
  const { graph = null, recorded = null } = placementRecords(card, repository) ?? {}
  const core = (card.imports ?? []).filter(placed => WITNESS_FILE.test(placed.from) && BUS_CORE.test(placed.to)).map(placed => `${card.name}: the witness ${placed.from} imports ${placed.to} of the bus core, and gate:bus only shrinks (D-1002, D-1019): run the witness on the bus fake`)
  const grown = graph === null || recorded === null ? [] : placementGrowth(card.imports!, graph, recorded).map(row => `${card.name}: the placement grows ${row.row} from ${row.now} to ${row.after} over ${RATCHET_FILE.path}: ${row.imports.map(placed => `${placed.from} imports ${placed.to}`).join('; ')}; every row of it only falls (D-1019), so intake admits no card that grows one: re-place the import in the nearest allowed home, ${nearestHome(graph, row.row, row.imports[0]!.to)}`)
  return [...core, ...grown]
}

function byFieldOrder(corrections: Correction[]): Correction[] {
  return [...corrections].sort((a, b) => FIELD_ORDER.indexOf(a.field) - FIELD_ORDER.indexOf(b.field))
}

function checkCard(card: DraftCard, assigned: number, facts: CheckFacts): CheckedCard {
  const checked = touchesChecked(card, facts.repository)
  const covering = coveringRuns(checked.touches, facts.repository)
  const touched = withCompanions(checked, [...covering, ...(card.runs ?? [])], facts.repository, facts.published ?? [])
  const runs = covering.filter(test => !touched.touches.some(touch => entryCovers(touch, test)))
  const depends = referencesChecked('depends', card.depends, facts)
  const blocks = referencesChecked('blocks', card.blocks, facts)
  const contour = contourCorrection(card)
  const decided = touchedOrCreated(touched.touches, createdPaths(card.creates))
  const decision = decisionCorrection(card, decided, facts.ownerMerges)
  const visual = declaredVisual(file => readerOf(facts.repository)?.(file) ?? null)
  return {
    ...card,
    task: withVisualLine(card.task, visualLineOf(visual, decided, card.witnesses)),
    contour: contour[0]?.now ?? card.contour,
    decision: decision[0]?.now ?? card.decision ?? unstatedDecision(card, decided, facts.ownerMerges),
    ...(runs.length === 0 ? {} : { runs: [...new Set([...(card.runs ?? []), ...runs])] }),
    touches: touched.touches,
    covering: runs,
    depends: depends.kept,
    blocks: blocks.kept,
    unclear: [
      ...card.unclear,
      ...touched.unclear,
      ...placementUnclear(card, facts.repository),
      ...depends.unclear,
      ...blocks.unclear,
      ...witnessesUnclear(card, facts.repository),
      ...runsUnclear(card),
    ],
    corrections: byFieldOrder([
      ...numberCorrection(card, assigned, facts),
      ...contour,
      ...decision,
      ...touched.corrections,
      ...depends.corrections,
      ...blocks.corrections,
    ]),
  }
}

export function checkDraft(cards: readonly DraftCard[], numbers: readonly number[], facts: CheckFacts): CheckedCard[] {
  return cards.map((card, index) => checkCard(card, numbers[index]!, facts))
}

const BUILT_ROOT = /(^|\/)dist\//
const BUILT_SCRIPT = /\.([cm]?)js$/
const NAMED_ENTRY_POINTS = 5

function sourceOfBuilt(file: string): string {
  return BUILT_ROOT.test(file) ? file.replace(BUILT_ROOT, `$1${SOURCE_OF_BUILT_ROOT.dist}/`).replace(BUILT_SCRIPT, '.$1ts') : file
}

function unreachableIn(dir: string, file: string, entries: readonly EntryPoint[], touches: readonly string[], created: readonly string[]): EntryPoint[] {
  const own = entries.filter(entry => entry.packageDir === packageDirOf(dir, file, created))
  if (own.length === 0)
    return []
  const reached = [...importReach(dir, own.flatMap(entry => [entry.path, sourceOfBuilt(entry.path)])), ...own.flatMap(entry => entry.declaredIn ?? [])]
  return touches.some(touch => reached.some(reachedFile => entryCovers(touch, reachedFile))) ? [] : own
}

export function unreachableCreatesRefusal(dir: string, cardId: number, touches: readonly string[], creates: readonly string[]): string | null {
  const created = createdPaths(creates).filter(isProductSource)
  if (created.length === 0 || created.some(file => entryPointKindOf(file) !== null))
    return null
  const entries = detectEntryPoints(dir)
  const judged = created.map(file => ({ file, unreached: unreachableIn(dir, file, entries, touches, createdPaths(creates)) })).find(each => each.unreached.length > 0)
  if (judged === undefined)
    return null
  const named = judged.unreached.slice(0, NAMED_ENTRY_POINTS).map(entry => `${entry.kind} ${entry.path}`).join(', ')
  return `#${cardId} creates ${judged.file}, a product module, and no touch reaches an entry point of its package (${named}${judged.unreached.length > NAMED_ENTRY_POINTS ? ', …' : ''}): nothing in the product can import it, so a witness can pass on code no user reaches; touch an entry point or a module one imports, or create the module as an entry point`
}

export const PLAN_FIELD = 'plan'

export interface PlanLink {
  id: string
  title: string
  goal: string
  file: string
}

export type CheckedPlan = { kind: 'plan', link: PlanLink } | { kind: 'refused', reasons: string[] }

function planFileRefusal(plan: DraftPlan, file: string, dir: string): string | null {
  if (path.isAbsolute(plan.file) || !isWithin(dir, file))
    return `plan ${plan.id}: ${plan.file} is outside the repository ${dir}; keep the plan file in the repository and name it by its path from the root`
  if (!existsSync(file))
    return `plan ${plan.id}: ${plan.file} does not exist in the repository`
  return null
}

function itemRefusals(cards: readonly DraftCard[], plan: DraftPlan, items: readonly string[]): string[] {
  return cards.flatMap((card) => {
    if (card.item === undefined)
      return [`${card.name}: names no 'item' of plan ${plan.id}; every card of a planned draft links to the row of the slice table it carries`]
    return items.includes(card.item) ? [] : [`${card.name}: item '${card.item}' has no row in the slice table of ${plan.file}; add the row, or name one of ${items.join(', ')}`]
  })
}

export function checkPlan(plan: DraftPlan | undefined, cards: readonly DraftCard[], dir: string): CheckedPlan | null {
  if (plan === undefined) {
    const named = cards.filter(card => card.item !== undefined).map(card => card.name)
    return named.length === 0 ? null : { kind: 'refused', reasons: [`${named.join(', ')} name an 'item', but the draft names no 'plan' to hold it`] }
  }
  const file = path.resolve(dir, plan.file)
  const fileRefused = planFileRefusal(plan, file, dir)
  if (fileRefused !== null)
    return { kind: 'refused', reasons: [fileRefused] }
  const items = sliceTableItems(readFileSync(file, 'utf8'))
  if (items.length === 0)
    return { kind: 'refused', reasons: [`plan ${plan.id}: ${plan.file} has no slice table; add ${SLICE_TABLE_SHAPE}`] }
  const reasons = itemRefusals(cards, plan, items)
  return reasons.length > 0 ? { kind: 'refused', reasons } : { kind: 'plan', link: { ...plan, file } }
}
