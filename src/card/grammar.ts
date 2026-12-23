import type { DatabaseSync } from 'node:sqlite'
import type { CARD_ADMITTED, CARD_DROPPED, CARD_MOVED, CARD_WAITING } from '../../scripts/core/events.js'
import type { ParkedTask } from './parking.js'
import { GENERATED_FILES } from '../../scripts/core/factory-paths.js'
import { createdPaths, isLayerEntry, isTestScope, layerNamedBy, pathsIn, pathsOutside } from '../../scripts/policy/touch-scope.js'
import { runsFieldOf } from './witness-fields.js'

export interface CardEvent {
  type: typeof CARD_ADMITTED | typeof CARD_MOVED | typeof CARD_DROPPED | typeof CARD_WAITING
  cardId: number
  ts: string
  dedupeKey: string
  payload: Record<string, unknown>
}

export interface SliceSources {
  read: (relative: string) => string | null
  filesUnder: (relative: string) => string[]
}

export interface SliceParent {
  card: number
  part: number
  of: number
}

export const UNCLEAR_PREFIX = 'unclear: '
export const WITNESSES_HEADING = 'Witnesses:'
export const COVERING_REASON = 'a test that imports a touched file, directly or through other modules, follows the touches: the rule in src/card/covering-tests.ts'
export const RUNS_PREFIX = 'Runs: '
const COVERING_TOUCH_CORRECTION_PREFIX = 'corrected: touches — (absent) → '
const COVERING_TOUCH_CORRECTION_SUFFIX = ` — ${COVERING_REASON}`

function coveringTouchOf(line: string): string[] {
  if (!line.startsWith(COVERING_TOUCH_CORRECTION_PREFIX) || !line.endsWith(COVERING_TOUCH_CORRECTION_SUFFIX))
    return []
  return [line.slice(COVERING_TOUCH_CORRECTION_PREFIX.length, -COVERING_TOUCH_CORRECTION_SUFFIX.length)]
}

function runsOfLine(line: string): string[] {
  if (!line.startsWith(RUNS_PREFIX))
    return coveringTouchOf(line)
  return line.slice(RUNS_PREFIX.length).split(',').map(entry => entry.trim()).filter(entry => entry !== '')
}

function runsEntriesOf(body: string): string[] {
  return [...new Set([...runsFieldOf(body), ...body.split('\n').flatMap(line => runsOfLine(line.trim()))])]
}

export function runsOf(body: string): string[] {
  return runsEntriesOf(body).filter(entry => !isLayerEntry(entry) && isTestScope(entry))
}

export function layerMasksOf(body: string): string[] {
  return runsEntriesOf(body).filter(isLayerEntry).map(layerNamedBy)
}

export function touchesWithoutRuns(touches: readonly string[], body: string): string[] {
  const runs = new Set(runsOf(body))
  return touches.filter(entry => !runs.has(entry))
}

const WRITTEN_SLICE_NAME = /^(.+)-slice-(\d+)$/
const CARD_LINE_NAME = /#\d+\s+(\S+)/

interface CardLine {
  card: number
  line: string
}

interface TransferredParents {
  cards: Record<string, SliceParent>
  unread: number[]
}

interface NamedSlice {
  card: number
  base: string
  part: number
}

function nameOnLine(line: string): string | null {
  return CARD_LINE_NAME.exec(line)?.[1] ?? null
}

function namedSlice(row: CardLine): NamedSlice | null {
  const slice = WRITTEN_SLICE_NAME.exec(nameOnLine(row.line) ?? '')
  return slice === null ? null : { card: row.card, base: slice[1]!, part: Number(slice[2]) }
}

export function parentsFromCardLines(rows: readonly CardLine[], among: readonly CardLine[]): TransferredParents {
  const siblings = among.flatMap(row => namedSlice(row) ?? [])
  const transferred: TransferredParents = { cards: {}, unread: [] }
  for (const slice of rows.flatMap(row => namedSlice(row) ?? [])) {
    const group = siblings.filter(other => other.base === slice.base)
    const parts = group.map(other => other.part)
    if (parts.filter(part => part === slice.part).length > 1) {
      transferred.unread.push(slice.card)
      continue
    }
    const stub = among.find(row => nameOnLine(row.line) === slice.base)?.card
    transferred.cards[String(slice.card)] = { card: stub ?? Math.min(...group.map(other => other.card)), part: slice.part, of: Math.max(new Set(parts).size, ...parts) }
  }
  return transferred
}

export const KINDS = ['implement', 'probe'] as const
export const SIZES = ['XS', 'S', 'M', 'L'] as const
export const CONTOURS = ['cheap', 'ladder'] as const
export const DECISIONS = ['owner', 'auto', 'none'] as const
export const CARD_PATH_REASON = /^Path \(D-76\):\s*(\S.*)$/m
export const CARD_GRAMMAR = '#<id> <name> [<kind>/<milestone>/<size>/<contour>/<decision>] · depends <#id …|—> · blocks <#id …|—>'
export const ADMIT_SOURCE = 'admit'
export const LANE_FILE = 'lane.json'

const LANE_NAME = /^(?:(?:lane|night)(?:-[\w.-]+)?|\d{4}-\d{2}-\d{2}-[a-z]+)$/

export function isLaneName(name: string): boolean {
  return LANE_NAME.test(name)
}

export const BUS_LANE = /^lane-\d+$/
const LANE_FOLDER = /^(?:lane|night)(?:-[\w.-]+)?$/

export function isLaneFolder(name: string): boolean {
  return LANE_FOLDER.test(name)
}

const DIRECTORY_SUFFIX = '/'

function directoryHeldByTouches(named: string, reach: readonly string[]): boolean {
  return named.endsWith(DIRECTORY_SUFFIX) && reach.some(entry => entry.startsWith(named) && entry.length > named.length)
}

export function pathsNamedOutside(parked: ParkedTask, named: string | readonly string[]): string[] {
  const reach = [...parked.task.touches, ...createdPaths(parked.creates)]
  return pathsOutside(parked.task.touches, parked.creates, typeof named === 'string' ? pathsIn(named) : named.filter(file => file !== ''))
    .filter(file => file !== GENERATED_FILES.factory.path && !directoryHeldByTouches(file, reach))
}

const DECISIONS_OF_KIND: Record<Kind, readonly Decision[]> = { implement: ['owner', 'auto'], probe: ['none'] }
const HEAD = /^#(\S+) (\S+) \[([^\]]*)\](.*)$/
const ID = /^\d+$/
const NAME = /^[a-z0-9-]+$/
const NONE = '—'
const DEPENDS = ' · depends '
const BLOCKS = ' · blocks '
const LEADING_IDS = /^#\d+(?:,? #\d+)*/
const BODY_CARD_PREFIX = 'card: '

export type Kind = typeof KINDS[number]
export type Milestone = string
export type Size = typeof SIZES[number]
export type Contour = typeof CONTOURS[number]
export type Decision = typeof DECISIONS[number]

export interface Card {
  id: number
  name: string
  kind: Kind
  milestone: Milestone
  size: Size
  contour: Contour
  decision: Decision
  depends: number[]
  blocks: number[]
  line: string
}

export type ParsedCard = { kind: 'card', card: Card } | { kind: 'refused', reason: string }

function refused(reason: string): ParsedCard {
  return { kind: 'refused', reason }
}

export function decisionsOf(kind: Kind): readonly Decision[] {
  return DECISIONS_OF_KIND[kind]
}

function oneOf<T extends string>(values: readonly T[], value: string): value is T {
  return (values as readonly string[]).includes(value)
}

function idsOf(text: string): number[] {
  return [...text.matchAll(/#(\d+)/g)].map(match => Number(match[1]))
}

function readDepends(value: string): number[] | null {
  if (value === NONE)
    return []
  return LEADING_IDS.exec(value)?.[0] === value ? idsOf(value) : null
}

function readBlocks(value: string): number[] | null {
  if (value === NONE || value.startsWith(`${NONE} `))
    return []
  const ids = LEADING_IDS.exec(value)?.[0]
  if (ids === undefined || (ids !== value && !value.startsWith(`${ids} `)))
    return null
  return idsOf(ids)
}

export function cardHead(card: Omit<Card, 'line'>): string {
  return `#${card.id} ${card.name} [${card.kind}/${card.milestone}/${card.size}/${card.contour}/${card.decision}]`
}

function idList(ids: readonly number[]): string {
  return ids.length === 0 ? NONE : ids.map(id => `#${id}`).join(', ')
}

export function cardLine(card: Omit<Card, 'line'>): string {
  return `${cardHead(card)}${DEPENDS}${idList(card.depends)}${BLOCKS}${idList(card.blocks)}`
}

export function cardTerms(card: Card): string {
  return `${card.kind} · ${card.contour} · ${card.decision}`
}

function milestoneRefusal(milestone: string, milestones: readonly string[] | undefined): string | null {
  if (milestones !== undefined)
    return milestones.includes(milestone) ? null : `milestone '${milestone}' is not one of ${milestones.join(', ')}`
  return milestone === NONE || NAME.test(milestone) ? null : `milestone '${milestone}' must be a slug of a-z, 0-9 and '-', or '${NONE}'`
}

export function parseCard(text: string, milestones?: readonly string[]): ParsedCard {
  const line = text.trim()
  const head = HEAD.exec(line)
  if (head === null)
    return refused(`'${line}' is not a card; a card is '${CARD_GRAMMAR}'`)
  const [, id, name, bracket, rest] = head as unknown as [string, string, string, string, string]
  if (!ID.test(id))
    return refused(`id '#${id}' is not a number`)
  if (!NAME.test(name))
    return refused(`name '${name}' must be a slug of a-z, 0-9 and '-'`)
  const fields = bracket.split('/')
  if (fields.length !== 5)
    return refused(`'[${bracket}]' must hold five fields: <kind>/<milestone>/<size>/<contour>/<decision>`)
  const [kind, milestone, size, contour, decision] = fields as [string, string, string, string, string]
  if (!oneOf(KINDS, kind))
    return refused(`kind '${kind}' is not one of ${KINDS.join(', ')}`)
  const milestoneRefused = milestoneRefusal(milestone, milestones)
  if (milestoneRefused !== null)
    return refused(milestoneRefused)
  if (!oneOf(SIZES, size))
    return refused(`size '${size}' is not one of ${SIZES.join(', ')}`)
  if (!oneOf(CONTOURS, contour))
    return refused(`contour '${contour}' is not one of ${CONTOURS.join(', ')}`)
  if (!oneOf(DECISIONS, decision))
    return refused(`decision '${decision}' is not one of ${DECISIONS.join(', ')}`)
  if (!DECISIONS_OF_KIND[kind].includes(decision))
    return refused(`kind ${kind} takes decision ${DECISIONS_OF_KIND[kind].join(' or ')}, not ${decision}`)
  if (!rest.startsWith(DEPENDS))
    return refused(`'· depends <#id …|—>' must follow '[${bracket}]'`)
  const blocksAt = rest.indexOf(BLOCKS, DEPENDS.length)
  if (blocksAt === -1)
    return refused(`'· blocks <#id …|—>' must follow the depends list`)
  const dependsText = rest.slice(DEPENDS.length, blocksAt)
  const blocksText = rest.slice(blocksAt + BLOCKS.length)
  const depends = readDepends(dependsText)
  if (depends === null)
    return refused(`depends '${dependsText}' must be '#<id>' entries or '—'`)
  const blocks = readBlocks(blocksText)
  if (blocks === null)
    return refused(`blocks '${blocksText}' must start with '#<id>' entries or '—'`)
  return { kind: 'card', card: { id: Number(id), name, kind, milestone, size, contour, decision, depends, blocks, line } }
}

function blocksOfCardLine(line: unknown): string | null {
  if (typeof line !== 'string')
    return null
  const parsed = parseCard(line)
  return parsed.kind === 'card' ? JSON.stringify(parsed.card.blocks) : null
}

export function registerCardFunctions(db: DatabaseSync, blocks: string): DatabaseSync {
  db.function(blocks, { deterministic: true }, blocksOfCardLine)
  return db
}

export function readBodyCard(body: string): ParsedCard {
  const first = body.split('\n')[0]!.trim()
  return parseCard(first.startsWith(BODY_CARD_PREFIX) ? first.slice(BODY_CARD_PREFIX.length) : first)
}
