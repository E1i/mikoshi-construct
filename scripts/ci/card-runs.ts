import type { CheckCatalogReader, CheckCatalogReads, CheckCatalogRepository, CheckCatalogs } from '../core/quality/check-catalog-tables.js'
import type { LayerMap } from '../core/quality/layer-map.js'
import type { BusEvent } from '../ports/bus-shapes.js'
import { existsSync } from 'node:fs'
import { layerMasksOf, runsOf } from '../../src/card/grammar.js'
import { parseParkingFile } from '../../src/card/parking.js'
import { witnessFieldsOf } from '../../src/card/witness-fields.js'
import { defaultBusPath } from '../core/layout/bus-path.js'
import { messageOf } from '../core/layout/errors.js'
import { globalRunReason, layersOfEntry, readLayerMap } from '../core/quality/layer-map.js'
import { isTest, withinTouches } from '../policy/touch-scope.js'
import { CHANGESET_READERS, declaredReadersOf, isChangesetNote } from './layers.js'

type LayersByFile = ReadonlyMap<string, readonly string[]>

export interface CardRunsSource {
  touches: readonly string[]
  runs: readonly string[]
  masks: readonly string[]
}

export interface CheckCatalog {
  testLayers: LayersByFile
  moduleLayers: LayersByFile
}

export class LayerWithoutTests extends Error {
  constructor(readonly layer: string) {
    super(`layer ${layer} meets no test of the check catalog`)
    this.name = 'LayerWithoutTests'
  }
}

export type CardRuns
  = | { full: true, why: string }
    | { layers: string[], paths: string[], tests: string[] }

function filesWithin(entry: string, catalog: LayersByFile): string[] {
  return [...catalog.keys()].filter(file => withinTouches(file, [entry]))
}

const TRAILING_GLOB = /\*\*$/

function declaredReaderLayers(touch: string, moduleLayers: LayersByFile): string[] {
  return (declaredReadersOf(touch.replace(TRAILING_GLOB, '')) ?? []).flatMap(reader => moduleLayers.get(reader) ?? [])
}

function touchedLayers(touch: string, moduleLayers: LayersByFile, map: LayerMap): string[] {
  const catalogued = filesWithin(touch, moduleLayers).flatMap(file => moduleLayers.get(file) ?? [])
  return catalogued.length > 0 ? catalogued : sortedUnique([...layersOfEntry(map, touch), ...declaredReaderLayers(touch, moduleLayers)])
}

function testsOfTouch(touch: string, testLayers: LayersByFile): string[] {
  if (isChangesetNote(touch))
    return CHANGESET_READERS.filter(test => testLayers.has(test))
  const within = filesWithin(touch, testLayers)
  return within.length === 0 && isTest(touch) ? [touch] : within
}

function sortedUnique(values: readonly string[]): string[] {
  return [...new Set(values)].sort()
}

function coveredBy(entry: string, tests: ReadonlySet<string>, testLayers: LayersByFile): boolean {
  const within = filesWithin(entry, testLayers)
  return within.length > 0 && within.every(test => tests.has(test))
}

function testsOfLayers(layers: readonly string[], testLayers: LayersByFile): Set<string> {
  return new Set([...testLayers].filter(([, own]) => own.some(layer => layers.includes(layer))).map(([test]) => test))
}

function runsCoverTouch(touch: string, { runs, masks }: CardRunsSource, { testLayers, moduleLayers }: CheckCatalog, map: LayerMap): boolean {
  if (withinTouches(touch, runs))
    return true
  const layers = touchedLayers(touch, moduleLayers, map)
  if (layers.length === 0)
    return false
  const ran = [...testsOfLayers(masks, testLayers), ...runs.flatMap(entry => filesWithin(entry, testLayers))]
  return layers.every(layer => masks.includes(layer)) || ran.some(test => layers.every(layer => testLayers.get(test)?.includes(layer)))
}

export function cardRunsOf(source: CardRunsSource, catalog: CheckCatalog, map: LayerMap = readLayerMap()): CardRuns {
  const { touches, runs, masks } = source
  const { testLayers, moduleLayers } = catalog
  if (testLayers.size === 0 || moduleLayers.size === 0)
    return { full: true, why: 'the check catalog is empty' }
  const global = touches.map(touch => globalRunReason(map, touch)).find((reason): reason is string => reason !== null)
  if (global !== undefined)
    return { full: true, why: global }
  const followed = touches.filter(touch => !runsCoverTouch(touch, source, catalog, map))
  const unknown = followed.find(touch => touchedLayers(touch, moduleLayers, map).length === 0 && testsOfTouch(touch, testLayers).length === 0 && !isChangesetNote(touch))
  if (unknown !== undefined)
    return { full: true, why: `${unknown} belongs to no layer of the check catalog` }
  const layers = sortedUnique([...masks, ...followed.flatMap(touch => touchedLayers(touch, moduleLayers, map))])
  const catalogued = [...testLayers.values()].flat()
  const untested = layers.find(layer => !catalogued.includes(layer))
  if (untested !== undefined)
    throw new LayerWithoutTests(untested)
  const ofLayers = testsOfLayers(layers, testLayers)
  const paths = runs.filter(entry => !coveredBy(entry, ofLayers, testLayers))
  const tests = sortedUnique([...ofLayers, ...followed.flatMap(touch => testsOfTouch(touch, testLayers)), ...paths])
  if (tests.length === 0)
    return { full: true, why: 'the card names no touch and no run' }
  return { layers, paths, tests }
}

export type CardLayers = Extract<CardRuns, { layers: string[] }>

function hasNoLayer(touch: string, { testLayers, moduleLayers }: CheckCatalog, map: LayerMap): boolean {
  return globalRunReason(map, touch) !== null || (touchedLayers(touch, moduleLayers, map).length === 0 && testsOfTouch(touch, testLayers).length === 0 && !isChangesetNote(touch))
}

export function sessionCardRunsOf(source: CardRunsSource, catalog: CheckCatalog, map: LayerMap = readLayerMap()): CardLayers {
  if (catalog.testLayers.size === 0 || catalog.moduleLayers.size === 0)
    return { layers: [], paths: [...source.runs], tests: sortedUnique(source.runs) }
  const reading = cardRunsOf({ ...source, touches: source.touches.filter(touch => !hasNoLayer(touch, catalog, map)) }, catalog, map)
  return 'full' in reading ? { layers: [], paths: [], tests: [] } : reading
}

export function checkCatalogOf(catalog: CheckCatalogReads): CheckCatalog {
  return { testLayers: catalog.layersByTest(), moduleLayers: catalog.layersByModule() }
}

interface CardTextRow { card_id: number, text: string }

function runsSourceOf(row: CardTextRow): CardRunsSource | null {
  const parsed = parseParkingFile(`${row.card_id}.md`, row.text)
  if (parsed.kind === 'refused')
    return null
  const { touches, body } = parsed.parked.task
  return { touches, runs: runsOf(body), masks: layerMasksOf(body) }
}

type BranchCards = Pick<CheckCatalogRepository, 'cardOfBranch' | 'textOf'>

function cardRowOfBranch(cards: BranchCards, branch: string): CardTextRow | null {
  const card = cards.cardOfBranch(branch)
  const text = card === null ? null : cards.textOf(card)
  return card === null || text === null ? null : { card_id: card, text }
}

export function runsSourceOfBranch(cards: BranchCards, branch: string): CardRunsSource | null {
  const row = cardRowOfBranch(cards, branch)
  return row === null ? null : runsSourceOf(row)
}

export interface BusCatalog extends CheckCatalog {
  unreadable?: string
}

export type BranchCardRuns = { kind: 'no-card' } | { kind: 'unreadable', why: string } | { kind: 'card', card: number, touches: readonly string[], reading: CardLayers, witnesses: string[], witnessesUnread?: boolean }

const WHITESPACE = /\s+/
const WITNESSES_LINE = 'witnesses: ['
const VITEST_RUN = /^pnpm (?:--silent )?exec vitest run\s+/
const TEST_NAME_FLAG = /\s(?:-t|--testNamePattern)[=\s](?:'[^']*'|"[^"]*"|[^\s'"]+)(?=\s|$)/g

function listOfJson(json: string): unknown {
  try {
    return JSON.parse(json) as unknown
  }
  catch {
    return null
  }
}

function witnessRunsOf(text: string): string[] {
  const lines = text.split('\n').filter(line => line.startsWith(WITNESSES_LINE))
  const list = lines.length === 1 ? listOfJson(lines[0]!.slice(WITNESSES_LINE.length - 1)) : null
  return Array.isArray(list) ? list.flatMap((field: unknown) => typeof field === 'object' && field !== null && 'run' in field && typeof field.run === 'string' ? [field.run] : []) : []
}

export function witnessTestsOf(text: string): string[] {
  return sortedUnique(witnessRunsOf(text).flatMap(run => run.split(WHITESPACE).filter(isTest)))
}

function runsOnlyTests(run: string): boolean {
  const files = run.trim().replaceAll(TEST_NAME_FLAG, '')
  return VITEST_RUN.test(files) && files.replace(VITEST_RUN, '').split(WHITESPACE).every(isTest)
}

export function everyWitnessIsRead(text: string): boolean {
  const fields = witnessFieldsOf(text)
  return fields !== null && fields.every(field => runsOnlyTests(field.run))
}

export interface BranchTests {
  tests: readonly string[]
  folders: readonly (readonly [string, string])[]
}

export const NO_BRANCH_TESTS: BranchTests = { tests: [], folders: [] }

export function withBranchTests<T extends CheckCatalog>(catalog: T, { tests, folders }: BranchTests): T {
  const testLayers = new Map(catalog.testLayers)
  for (const test of tests) {
    const own = folders.filter(([folder]) => test.startsWith(folder)).map(([, layer]) => layer)
    if (own.length > 0)
      testLayers.set(test, sortedUnique([...(testLayers.get(test) ?? []), ...own]))
  }
  return { ...catalog, testLayers }
}

function cardRunsIn(catalog: BranchCards & CheckCatalogReads, branch: string, branchTests: BranchTests): BranchCardRuns {
  const row = cardRowOfBranch(catalog, branch)
  const source = row === null ? null : runsSourceOf(row)
  if (row === null || source === null)
    return { kind: 'no-card' }
  return { kind: 'card', card: row.card_id, touches: source.touches, reading: sessionCardRunsOf(source, withBranchTests(checkCatalogOf(catalog), branchTests)), witnesses: witnessTestsOf(row.text), ...(everyWitnessIsRead(row.text) ? {} : { witnessesUnread: true }) }
}

export function branchCardRuns(branch: string, catalogs: CheckCatalogReader, busPath: string = defaultBusPath(), branchTests: BranchTests = NO_BRANCH_TESTS): BranchCardRuns {
  try {
    return catalogs.read<BranchCardRuns>(busPath, { kind: 'no-card' }, catalog => cardRunsIn(catalog, branch, branchTests))
  }
  catch (error) {
    if (error instanceof LayerWithoutTests)
      throw error
    return { kind: 'unreadable', why: messageOf(error) }
  }
}

export type { BusEvent }

export class NoBusFile extends Error {
  constructor(busPath: string) {
    super(`no bus file at ${busPath}`)
  }
}

export function appendBusEvent(event: BusEvent, catalogs: Pick<CheckCatalogs, 'write'>, busPath: string = defaultBusPath()): void {
  if (!existsSync(busPath))
    throw new NoBusFile(busPath)
  catalogs.write(busPath, catalog => catalog.append(event))
}

export const EMPTY_CATALOG: BusCatalog = { testLayers: new Map(), moduleLayers: new Map() }

export function busCheckCatalog(catalogs: CheckCatalogReader, busPath: string = defaultBusPath()): BusCatalog {
  try {
    return catalogs.read<BusCatalog>(busPath, EMPTY_CATALOG, checkCatalogOf)
  }
  catch (error) {
    return { ...EMPTY_CATALOG, unreadable: `the check catalog could not be read: ${messageOf(error)}` }
  }
}

export interface CardReading {
  runs: string[]
  fullReading?: string
}

export function cardReadingOf(touches: readonly string[], named: string[], masks: readonly string[], catalog: BusCatalog): CardReading {
  if (catalog.unreadable !== undefined)
    return { runs: named, fullReading: catalog.unreadable }
  const reading = cardRunsOf({ touches, runs: named, masks }, catalog)
  return 'full' in reading
    ? { runs: named, fullReading: reading.why }
    : { runs: [...new Set([...named, ...reading.tests])] }
}
