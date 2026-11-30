import type { SliceSources } from './grammar.js'
import { FACTORY_FORMER_FOLDERS, GENERATED_FILES, RATCHET_FILE } from '../../scripts/core/factory-paths.js'
import { PREFIX_SUFFIX } from '../../scripts/policy/touch-scope.js'
import { GENERATED_WITH, groupsOf, riskReading, SEAM_PREFIX, sliceLine } from './risk.js'

export const AREAS = ['mechanism', 'prompts', 'templates', 'documents', 'generated'] as const
export const SIGNALS = ['touches', 'self', 'generated', 'unclear'] as const
export const MAX_TOUCHES = 6
export const MAX_AREAS = 2
export const MAX_UNCLEAR = 2
export const SIGNALS_TO_SPLIT = 2
export const CHARACTERS_PER_TOKEN = 2
export const START_TOKENS = 35_000
export const REASONING_SHARE = 0.4
export const DEFAULT_CARD_LINE = 150_000
export const CARD_SIZES = ['XS', 'S', 'M', 'L'] as const
export const EDDIES_FILE = '.claude/eddies.json'
const LINE_BY_SIZE_FIELD = 'cardContextLineBySize'
const LINE_FIELD = 'cardContextLine'
const PERCENT = 100
const VOLUME_LABEL = 'volume'
const MECHANISM_A_TASK_RUNS_ON = [
  ...FACTORY_FORMER_FOLDERS.ghosts,
  ...FACTORY_FORMER_FOLDERS.shift,
  'scripts/construct/implement.workflow',
  'scripts/construct/check-acceptance.mjs',
  '.claude/agents/harness.md',
]
const CROSSING_EVERY_AREA = ['tests', '.changeset']
const AREA_ROOTS: readonly (readonly [string, Area])[] = [
  ['.claude', 'prompts'],
  ['templates', 'templates'],
  ['docs', 'documents'],
  ['architecture', 'documents'],
]
const UNSLICEABLE = 'alone hold more reading than one session, so no slice of the volume seam fits; narrow them by hand'
const SLICES_MIX_RISK = 'its slices by area would still hold R1 together with R3–R4 work, so the risk seam slices instead'
const VOLUME_PRINCIPLE = 'size the work, not the files: a card reads the symbols and sections it names with their direct neighbours, one entry of a registry per entry it changes, one example of a mechanical migration whose edit is scripted, and nothing of a generated file, which its generator rebuilds unless the card concerns that generator; touches declare the boundary and ownership, so a large touched file never raises the size by itself, and a large file the card names nothing in is unclear scope that takes a short probe and a re-estimate, not a larger size; when the named work passes the reading budget of the size, the context line less the start of a session and a reserve for reasoning, the card raises its size to one whose budget holds it or is cut into slices that each fit; a generated file stays with its sources, a lock file with its manifest and a template with its twin; a person confirms the size or the slices, or keeps the card whole with the reason written'
const UNCLEAR_SCOPE = 'name no symbol or section of the card in a large file, so their scope is unclear: a short probe names what changes and the card is re-estimated, not raised'
export const LARGE_FILE_LINES = 400
export const LARGE_FILE_CHARACTERS = 24_000
export const NEIGHBOUR_LINES = 40
export const REGISTRY_ENTRY_CHARACTERS = 400
export const MIGRATION_FILES = 3
const MIN_SYMBOL_LENGTH = 3
const REGISTRY = /^(?:contract|declarations)\/.+\.json$|\.known\.json$/
const GENERATOR_SCRIPT = /^(?:scripts|src)\/.+\.(?:[cm]?ts|[cm]?js)$/
const BACKTICKED = /`([\w$.]+)`/g
const PACKAGE_FILE = 'package.json'
const SCRIPT_PATH = /\b(?:scripts|src)\/[\w./-]+\.[cm]?[jt]s\b/g
const SCRIPTED_EDIT = /\b(?:replace|rename|migrate|migration|codemod|scripted)\b/i
const COMPOUND_IDENTIFIER = /\b(?:[a-z][a-z\d]*[A-Z][\w$]*|[A-Z][a-z\d]+[A-Z][\w$]*|[A-Za-z][A-Za-z\d]*_[\w$]+)\b/g
const LINE_BREAK = 1
export const HISTORY_NEIGHBOURS = 5
export const HISTORY_MINIMUM = 3
export const HISTORY_PREFIX = 'history: '
const HISTORY_PRINCIPLE = 'a card is sized by the measured cost, total time and rounds, of the closed cards closest to it in the reading its work names, and every closed card adds its record, so the size is refined as history grows; a person confirms the size or keeps the declared one with the reason written'

export interface PastCard {
  card: number
  estimate: { reading: number | null }
  readBeforeEdit: { value: number | null }
  rounds: { value: number }
  time?: { value: number | null }
  costSize?: string
}

export interface HistorySize {
  size: string
  cards: number[]
  minutes: number | null
  rounds: number | null
}

interface GeneratedOutput {
  path: string
  rebuild: readonly string[]
}

interface ResolvedOutput {
  path: string
  generators: readonly string[]
}

const GENERATED_OUTPUTS: readonly GeneratedOutput[] = [
  ...Object.values(GENERATED_FILES).map(row => ({ path: row.path.replace(/\/$/, ''), rebuild: row.rebuild ?? [] })),
  { path: RATCHET_FILE.path, rebuild: RATCHET_FILE.rebuild },
]
const PRINCIPLE = 'slice by complexity first, by the risk matrix R1–R4 when these slices do not hold; a person confirms the slices or keeps the card whole with the reason written'

export type Area = typeof AREAS[number]
export type SignalName = typeof SIGNALS[number]

export interface Signal {
  name: SignalName
  detail: string
}

export interface ProposedSlice {
  area: Area
  touches: string[]
}

export interface SplitVerdict {
  split: boolean
  signals: Signal[]
  slices: ProposedSlice[]
  mixed: boolean
}

export interface VolumeVerdict {
  over: boolean
  tokens: number
  size: string | null
  line: number
  budget: number
  raiseTo: string | null
  slices: string[][]
  mixed: boolean
  unsliceable: string[]
  unclear: string[]
  fromHistory: HistorySize | null
}

export interface TouchReading {
  touch: string
  characters: number
  unclear: boolean
}

interface FileText {
  touch: string
  file: string
  prefix: boolean
  lines: string[]
  symbols: string[]
}

export interface ComplexityInput {
  touches: readonly string[]
  unclear: number
  covering?: readonly string[]
}

function scopeOf(entry: string): { path: string, prefix: boolean } {
  return entry.endsWith(PREFIX_SUFFIX) ? { path: entry.slice(0, -PREFIX_SUFFIX.length), prefix: true } : { path: entry, prefix: false }
}

function under(path: string, root: string): boolean {
  return path === root || path.startsWith(`${root}/`)
}

function reaches(entry: string, root: string): boolean {
  const scope = scopeOf(entry)
  return under(scope.path, root) || (scope.prefix && under(root, scope.path))
}

function areaOf(entry: string): Area | null {
  const scope = scopeOf(entry).path
  if (Object.keys(GENERATED_WITH).includes(scope))
    return 'generated'
  if (CROSSING_EVERY_AREA.some(root => under(scope, root)))
    return null
  const rooted = AREA_ROOTS.find(([root]) => under(scope, root))
  if (rooted !== undefined)
    return rooted[1]
  return !scope.includes('/') && scope.endsWith('.md') ? 'documents' : 'mechanism'
}

function touchesSignal(touches: readonly string[], areas: readonly Area[]): Signal[] {
  if (touches.length <= MAX_TOUCHES && areas.length <= MAX_AREAS)
    return []
  return [{ name: 'touches', detail: `${touches.length} touches over ${areas.length} areas (${areas.join(', ')}); more than ${MAX_TOUCHES} touches or ${MAX_AREAS} areas` }]
}

function selfSignal(touches: readonly string[]): Signal[] {
  const reached = touches.filter(entry => MECHANISM_A_TASK_RUNS_ON.some(root => reaches(entry, root)))
  return reached.length === 0 ? [] : [{ name: 'self', detail: `touches the mechanism the task runs on: ${reached.join(', ')}` }]
}

function generatedSignal(touches: readonly string[]): Signal[] {
  return Object.entries(GENERATED_WITH).flatMap(([generated, sources]) => {
    if (!touches.some(entry => reaches(entry, generated)))
      return []
    const withSources = touches.filter(entry => sources.some(source => reaches(entry, source)))
    return withSources.length === 0 ? [] : [{ name: 'generated' as const, detail: `generated ${generated} with its sources ${withSources.join(', ')}` }]
  })
}

function unclearSignal(unclear: number): Signal[] {
  return unclear <= MAX_UNCLEAR ? [] : [{ name: 'unclear', detail: `${unclear} unclear fields; more than ${MAX_UNCLEAR}` }]
}

function areaOfGroup(touches: readonly string[], groups: readonly number[], index: number): Area | null {
  const members = touches.filter((_, at) => groups[at] === groups[index])
  const present = new Set(members.map(areaOf))
  return AREAS.find(area => present.has(area)) ?? null
}

function slicesByArea(touches: readonly string[]): ProposedSlice[] {
  const groups = groupsOf(touches)
  const areaOfTouch = touches.map((_, index) => areaOfGroup(touches, groups, index))
  const slices = AREAS
    .map(area => ({ area, touches: touches.filter((_, index) => areaOfTouch[index] === area) }))
    .filter(slice => slice.touches.length > 0)
  const crossing = touches.filter((_, index) => areaOfTouch[index] === null)
  const host = slices.find(slice => slice.area === 'mechanism') ?? slices[0]
  host?.touches.push(...crossing)
  return slices
}

function mixesRisk(touches: readonly string[]): boolean {
  return riskReading(touches, false).slices.length > 0
}

export function namedSymbols(task: string): string[] {
  const backticked = [...task.matchAll(BACKTICKED)].map(match => match[1]!)
  const compound = [...task.matchAll(COMPOUND_IDENTIFIER)].map(match => match[0])
  return [...new Set([...backticked, ...compound])].filter(symbol => symbol.length >= MIN_SYMBOL_LENGTH)
}

function packageScriptsOf(sources: SliceSources): Record<string, unknown> {
  try {
    const scripts = (JSON.parse(sources.read(PACKAGE_FILE) ?? '{}') as { scripts?: unknown }).scripts
    return scripts !== null && typeof scripts === 'object' ? scripts as Record<string, unknown> : {}
  }
  catch {
    return {}
  }
}

function generatorsOf(rebuild: readonly string[], scripts: Readonly<Record<string, unknown>>): string[] {
  return rebuild.flatMap((argument) => {
    if (GENERATOR_SCRIPT.test(argument))
      return [argument]
    const command = scripts[argument]
    return typeof command === 'string' ? [...command.matchAll(SCRIPT_PATH)].map(match => match[0]) : []
  })
}

function resolvedOutputs(sources: SliceSources): ResolvedOutput[] {
  const scripts = packageScriptsOf(sources)
  return GENERATED_OUTPUTS.map(output => ({ path: output.path, generators: generatorsOf(output.rebuild, scripts) }))
}

function rebuiltByItsGenerator(path: string, touches: readonly string[], outputs: readonly ResolvedOutput[]): boolean {
  const output = outputs.find(each => under(path, each.path))
  return output !== undefined && !touches.some(entry => output.generators.includes(scopeOf(entry).path))
}

function isLarge(lines: readonly string[], characters: number): boolean {
  return lines.length > LARGE_FILE_LINES || characters > LARGE_FILE_CHARACTERS
}

function namedCharacters(lines: readonly string[], symbols: readonly string[]): number {
  const kept = new Set<number>()
  lines.forEach((line, at) => {
    if (!symbols.some(symbol => line.includes(symbol)))
      return
    for (let near = Math.max(0, at - NEIGHBOUR_LINES); near <= Math.min(lines.length - 1, at + NEIGHBOUR_LINES); near++)
      kept.add(near)
  })
  const lastLineHasNoBreak = kept.has(lines.length - 1) ? LINE_BREAK : 0
  return [...kept].reduce((sum, at) => sum + lines[at]!.length + LINE_BREAK, 0) - lastLineHasNoBreak
}

function textsOf(touch: string, touches: readonly string[], sources: SliceSources, symbols: readonly string[], outputs: readonly ResolvedOutput[]): FileText[] {
  const scope = scopeOf(touch)
  const files = scope.prefix ? sources.filesUnder(scope.path) : [scope.path]
  return files.flatMap((file) => {
    const text = rebuiltByItsGenerator(file, touches, outputs) ? null : sources.read(file)
    if (text === null)
      return []
    const lines = text.split('\n')
    return [{ touch, file, prefix: scope.prefix, lines, symbols: symbols.filter(symbol => text.includes(symbol)) }]
  })
}

function migrationExamples(texts: readonly FileText[]): Map<string, string> {
  const filesOf = new Map<string, string[]>()
  for (const text of texts) {
    for (const symbol of text.symbols)
      filesOf.set(symbol, [...new Set([...(filesOf.get(symbol) ?? []), text.file])])
  }
  return new Map([...filesOf].flatMap(([symbol, files]) => (files.length > MIGRATION_FILES ? [[symbol, files[0]!] as const] : [])))
}

function fileReading(text: FileText, examples: ReadonlyMap<string, string>): { characters: number, unclear: boolean } {
  const symbols = text.symbols.filter(symbol => (examples.get(symbol) ?? text.file) === text.file)
  const migrationCopy = text.symbols.length > 0 && symbols.length === 0
  const characters = text.lines.reduce((sum, line) => sum + line.length + LINE_BREAK, 0) - LINE_BREAK
  if (migrationCopy || (text.prefix && symbols.length === 0))
    return { characters: 0, unclear: false }
  if (!isLarge(text.lines, characters))
    return { characters, unclear: false }
  if (symbols.length > 0)
    return { characters: namedCharacters(text.lines, symbols), unclear: false }
  return { characters: LARGE_FILE_CHARACTERS, unclear: true }
}

export function workReadings(touches: readonly string[], sources: SliceSources, task: string = ''): TouchReading[] {
  const symbols = namedSymbols(task)
  const outputs = resolvedOutputs(sources)
  const texts = touches.map(touch => scopeOf(touch).prefix || !REGISTRY.test(touch) ? textsOf(touch, touches, sources, symbols, outputs) : [])
  const examples = SCRIPTED_EDIT.test(task) ? migrationExamples(texts.flat()) : new Map<string, string>()
  return touches.map((touch, index) => {
    const scope = scopeOf(touch)
    if (!scope.prefix && REGISTRY.test(scope.path) && !rebuiltByItsGenerator(scope.path, touches, outputs))
      return { touch, characters: REGISTRY_ENTRY_CHARACTERS, unclear: false }
    const files = texts[index]!.map(text => fileReading(text, examples))
    return { touch, characters: files.reduce((sum, file) => sum + file.characters, 0), unclear: files.some(file => file.unclear) }
  })
}

function tokensOf(characters: number): number {
  return Math.ceil(characters / CHARACTERS_PER_TOKEN)
}

function positive(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

function eddiesOf(sources: SliceSources): Record<string, unknown> {
  try {
    const parsed = JSON.parse(sources.read(EDDIES_FILE) ?? '{}') as unknown
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {}
  }
  catch {
    return {}
  }
}

export function cardLineOf(size: string | null, sources: SliceSources): number {
  const eddies = eddiesOf(sources)
  const bySize = eddies[LINE_BY_SIZE_FIELD]
  const sized = size !== null && bySize !== null && typeof bySize === 'object' ? positive((bySize as Record<string, unknown>)[size]) : null
  return sized ?? positive(eddies[LINE_FIELD]) ?? DEFAULT_CARD_LINE
}

export function readingBudget(line: number): number {
  return Math.max(0, Math.floor(line * (1 - REASONING_SHARE)) - START_TOKENS)
}

function sizeThatHolds(size: string | null, tokens: number, sources: SliceSources): string | null {
  const from = CARD_SIZES.findIndex(each => each === size)
  return CARD_SIZES.slice(from + 1).find(larger => tokens <= readingBudget(cardLineOf(larger, sources))) ?? null
}

function packedByVolume(touches: readonly string[], characters: readonly number[], budgetCharacters: number): { touches: string[], characters: number }[] {
  const groups = groupsOf(touches)
  const packed: { touches: string[], characters: number }[] = []
  for (const group of new Set(groups)) {
    const members = touches.flatMap((touch, index) => (groups[index] === group ? [{ touch, characters: characters[index]! }] : []))
    const weight = members.reduce((sum, member) => sum + member.characters, 0)
    const last = packed.at(-1)
    if (last !== undefined && last.characters + weight <= budgetCharacters) {
      last.touches.push(...members.map(member => member.touch))
      last.characters += weight
    }
    else {
      packed.push({ touches: members.map(member => member.touch), characters: weight })
    }
  }
  return packed
}

function pastReading(past: PastCard): number | null {
  return past.estimate.reading ?? past.readBeforeEdit.value
}

function readingDistance(a: number, b: number): number {
  return Math.abs(Math.log1p(a) - Math.log1p(b))
}

function median(values: readonly number[]): number | null {
  const ordered = [...values].sort((a, b) => a - b)
  return ordered.length === 0 ? null : ordered[Math.floor(ordered.length / 2)]!
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function fieldOf(record: Record<string, unknown>, key: string): Record<string, unknown> {
  const value = record[key]
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : {}
}

export function pastCardOf(calibration: unknown): PastCard | null {
  if (typeof calibration !== 'object' || calibration === null)
    return null
  const record = calibration as Record<string, unknown>
  const card = numberOrNull(record.card)
  const rounds = numberOrNull(fieldOf(record, 'rounds').value)
  if (card === null || rounds === null)
    return null
  return {
    card,
    estimate: { reading: numberOrNull(fieldOf(record, 'estimate').reading) },
    readBeforeEdit: { value: numberOrNull(fieldOf(record, 'readBeforeEdit').value) },
    rounds: { value: rounds },
    time: { value: numberOrNull(fieldOf(record, 'time').value) },
    ...(typeof record.costSize === 'string' ? { costSize: record.costSize } : {}),
  }
}

export function sizeFromHistory(tokens: number, history: readonly PastCard[]): HistorySize | null {
  const measured = history.flatMap((past) => {
    const reading = pastReading(past)
    const at = CARD_SIZES.findIndex(each => each === past.costSize)
    return reading === null || at < 0 ? [] : [{ past, reading, at }]
  })
  if (measured.length < HISTORY_MINIMUM)
    return null
  const similar = measured
    .sort((a, b) => readingDistance(a.reading, tokens) - readingDistance(b.reading, tokens) || b.past.card - a.past.card)
    .slice(0, HISTORY_NEIGHBOURS)
  const minutes = similar.flatMap(each => (typeof each.past.time?.value === 'number' ? [each.past.time.value] : []))
  return {
    size: CARD_SIZES[median(similar.map(each => each.at))!]!,
    cards: similar.map(each => each.past.card).sort((a, b) => a - b),
    minutes: median(minutes),
    rounds: median(similar.map(each => each.past.rounds.value)),
  }
}

export function volumeSignal(touches: readonly string[], sources: SliceSources, size: string | null = null, task: string = '', history: readonly PastCard[] = []): VolumeVerdict {
  const readings = workReadings(touches, sources, task)
  const characters = readings.map(reading => reading.characters)
  const unclear = readings.filter(reading => reading.unclear).map(reading => reading.touch)
  const total = characters.reduce((sum, count) => sum + count, 0)
  const named = readings.reduce((sum, reading) => sum + (reading.unclear ? 0 : reading.characters), 0)
  const line = cardLineOf(size, sources)
  const budget = readingBudget(line)
  const budgetCharacters = budget * CHARACTERS_PER_TOKEN
  const tokens = tokensOf(total)
  const measured = { tokens, size, line, budget, unclear, fromHistory: sizeFromHistory(tokens, history) }
  if (total <= budgetCharacters)
    return { ...measured, over: false, raiseTo: null, slices: [], mixed: false, unsliceable: [] }
  if (unclear.length > 0 && named <= budgetCharacters)
    return { ...measured, over: true, raiseTo: null, slices: [], mixed: false, unsliceable: [] }
  const packed = packedByVolume(touches, characters, budgetCharacters)
  const unsliceable = packed.filter(slice => slice.characters > budgetCharacters).flatMap(slice => slice.touches)
  const slices = unsliceable.length > 0 ? [] : packed.map(slice => slice.touches)
  const mixed = slices.length > 1 && slices.some(mixesRisk)
  return { ...measured, over: true, raiseTo: sizeThatHolds(size, tokens, sources), slices: slices.length > 1 && !mixed ? slices : [], mixed, unsliceable }
}

export function splitSignal(input: ComplexityInput): SplitVerdict {
  const present = new Set(input.touches.map(areaOf))
  const areas = AREAS.filter(area => present.has(area))
  const signals = [
    ...touchesSignal(input.touches.filter(entry => !(input.covering ?? []).includes(entry)), areas),
    ...selfSignal(input.touches),
    ...generatedSignal(input.touches),
    ...unclearSignal(input.unclear),
  ]
  const split = new Set(signals.map(signal => signal.name)).size >= SIGNALS_TO_SPLIT
  const slices = split ? slicesByArea(input.touches) : []
  const mixed = slices.length > 1 && slices.some(slice => mixesRisk(slice.touches))
  return { split, signals, slices: slices.length > 1 && !mixed ? slices : [], mixed }
}

export function seamLines(verdict: SplitVerdict, depends: readonly (readonly number[])[] = []): string[] {
  if (!verdict.split)
    return []
  return [
    `${SEAM_PREFIX}complexity — ${[...verdict.signals.map(signal => signal.detail), ...(verdict.mixed ? [SLICES_MIX_RISK] : [])].join('; ')} — ${PRINCIPLE}`,
    ...verdict.slices.map((slice, index) => sliceLine(index, slice.area, slice.touches, depends[index])),
  ]
}

function budgetOrigin(verdict: VolumeVerdict): string {
  const card = verdict.size === null ? 'a card of unknown size' : `an ${verdict.size} card`
  return `of ${card}: its line ${verdict.line} less ${START_TOKENS} for the start and ${REASONING_SHARE * PERCENT}% of the line for reasoning`
}

function raiseLine(verdict: VolumeVerdict): string {
  return verdict.raiseTo === null ? '' : `; raise its size to ${verdict.raiseTo}, whose budget holds this reading, or take the cut`
}

export function volumeLines(verdict: VolumeVerdict, depends: readonly (readonly number[])[] = []): string[] {
  if (!verdict.over)
    return []
  return [
    `${SEAM_PREFIX}${VOLUME_LABEL} — about ${verdict.tokens} tokens of reading in the work the card names; more than ${verdict.budget}, the reading budget ${budgetOrigin(verdict)}${raiseLine(verdict)}${verdict.unclear.length > 0 ? `; ${verdict.unclear.join(', ')} ${UNCLEAR_SCOPE}` : ''}${verdict.unsliceable.length > 0 ? `; ${verdict.unsliceable.join(', ')} ${UNSLICEABLE}` : ''}${verdict.mixed ? `; ${SLICES_MIX_RISK}` : ''} — ${VOLUME_PRINCIPLE}`,
    ...verdict.slices.map((touches, index) => sliceLine(index, VOLUME_LABEL, touches, depends[index])),
  ]
}

function costText(fromHistory: HistorySize): string {
  const minutes = fromHistory.minutes === null ? 'no recorded time' : `a median of ${fromHistory.minutes} minutes`
  return `${minutes} and ${fromHistory.rounds ?? 0} rounds`
}

export function historyLines(verdict: VolumeVerdict): string[] {
  const { fromHistory } = verdict
  if (fromHistory === null || fromHistory.size === verdict.size)
    return []
  const cards = fromHistory.cards.map(card => `#${card}`).join(', ')
  return [`${HISTORY_PREFIX}size ${fromHistory.size}, not ${verdict.size ?? 'unstated'} — the ${fromHistory.cards.length} closed cards closest to this one in reading (${cards}) took ${costText(fromHistory)} — ${HISTORY_PRINCIPLE}`]
}
