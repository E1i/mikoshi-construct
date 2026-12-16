import type { Correction } from './check.js'
import path from 'node:path'
import { FACTORY_FOLDERS, GENERATED_FILES } from '../../../scripts/core/factory-paths.js'
import { entryCovers, PREFIX_SUFFIX } from '../../../scripts/policy/touch-scope.js'
import { UNCLEAR_PREFIX } from '../../card/grammar.js'
import { admitCorrectionsNeedPerson } from './confirm.js'
import { CORRECTED_PREFIX } from './slice.js'

export interface SettleTree {
  exists: (relative: string) => boolean
  read: (relative: string) => string | null
  filesUnder: (directory: string) => string[]
  testsCovering: (touches: readonly string[]) => string[]
}

export interface SettleCard {
  touches: readonly string[]
  creates: readonly string[]
  body: string
}

export interface LiveCard {
  id: number
  touches: readonly string[]
}

export interface SettledTouches {
  touches: string[]
  widened: Correction[]
  shared: Correction[]
  slices: Map<string, string[]>
}

export const IMPORTER_REASON = 'a file beside a touched file imports it, so a change of the touched file\'s surface edits it too'
export const TEST_SUPPORT_REASON = 'a test that covers a touched file builds its fixture with this helper, so the tests of the change edit it too'
export const NAMED_TARGET_REASON = 'the card text names it as the module the change moves onto, and no touched file imports it yet'
export const MODULE_FILES_REASON = 'the card creates a file, and every created file gets its owner row in the generated module registry'
export const SEAM_AREAS = 4
export const SHARED_REASON = 'a live card touches it too; the lane orders the two, so neither session stops on it'

const TEST_ROOTS = ['tests', ...FACTORY_FOLDERS.tests]
const CODE_ROOTS = ['src', 'scripts']
const CODE_FILE = /\.[cm]?tsx?$/
const TEST_FILE = /\.(?:test|spec)\.[cm]?tsx?$/
const PENDING_CHANGESETS = '.changeset/'
const RELATIVE_IMPORT = /(?:\bfrom|\bimport)\s*(?:\(\s*)?['"](\.{1,2}\/[^'"]+)['"]/g
const NAMED_CODE_PATH = /(?<![\w./-])(?:src|scripts)\/[\w./-]+\.ts\b/g
const MOVE_TARGET = /\bonto\b[^\n]*?(?:\.(?=\s|$)|\n|$)/g
const UNSHARED_ROOTS = ['contract/', 'declarations/', '.changeset/']
const SUBCOMMAND_ROOT = 'src/commands'

const SHARED_NOTE = new RegExp(`^${CORRECTED_PREFIX}touches — (.+) → \\1 — shared with #\\d+(?:, #\\d+)*: ${SHARED_REASON}$`)

function underTestRoot(file: string): boolean {
  return TEST_ROOTS.some(root => file.startsWith(`${root}/`))
}

function isTest(file: string): boolean {
  return underTestRoot(file) || TEST_FILE.test(file)
}

function isCode(file: string): boolean {
  return CODE_FILE.test(file) && !file.endsWith('.d.ts')
}

export function areaOf(entry: string): string | null {
  const scope = entry.endsWith(PREFIX_SUFFIX) ? entry.slice(0, -PREFIX_SUFFIX.length) : entry
  if (isTest(scope) || !CODE_ROOTS.some(root => scope.startsWith(`${root}/`)))
    return null
  const parts = scope.split('/')
  return parts.slice(0, scope.startsWith(`${SUBCOMMAND_ROOT}/`) ? 3 : 2).join('/')
}

export function importsOf(importer: string, text: string): string[] {
  return [...text.matchAll(RELATIVE_IMPORT)].map(match => path.posix.normalize(path.posix.join(path.posix.dirname(importer), match[1]!)).replace(/\.([cm]?)js$/, '.$1ts'))
}

class Widening {
  readonly touches: string[]
  readonly widened: Correction[] = []

  constructor(touches: readonly string[]) {
    this.touches = [...touches]
  }

  add(file: string, reason: string): void {
    if (this.touches.some(touch => entryCovers(touch, file)))
      return
    this.touches.push(file)
    this.widened.push({ field: 'touches', was: '(absent)', now: file, reason })
  }
}

function touchedCode(card: SettleCard, tree: SettleTree): string[] {
  return card.touches.filter(touch => isCode(touch) && !isTest(touch) && tree.exists(touch))
}

function importing(tree: SettleTree, candidates: readonly string[], touched: ReadonlySet<string>): string[] {
  return candidates.filter(candidate => importsOf(candidate, tree.read(candidate) ?? '').some(target => touched.has(target)))
}

function siblingsOf(tree: SettleTree, file: string): string[] {
  const directory = path.posix.dirname(file)
  return tree.filesUnder(directory).filter(entry => path.posix.dirname(entry) === directory && isCode(entry) && !isTest(entry))
}

function helpersOfCoveringTests(tree: SettleTree, code: readonly string[]): string[] {
  const covering = code.length === 0 ? [] : tree.testsCovering(code)
  const imported = covering.flatMap(test => importsOf(test, tree.read(test) ?? ''))
  return [...new Set(imported)].filter(file => isTest(file) && isCode(file) && !TEST_FILE.test(file) && tree.exists(file))
}

function namedTargets(card: SettleCard, tree: SettleTree, code: readonly string[]): string[] {
  const imported = new Set(code.flatMap(file => importsOf(file, tree.read(file) ?? '')))
  const named = [...new Set((card.body.match(MOVE_TARGET) ?? []).flatMap(sentence => sentence.match(NAMED_CODE_PATH) ?? []))]
  return named.filter(file => !isTest(file) && !imported.has(file) && !card.creates.includes(file) && tree.exists(file))
}

function createsModuleFiles(card: SettleCard): boolean {
  return card.creates.some(file => !file.startsWith(PENDING_CHANGESETS))
}

function slicesOf(touches: readonly string[]): Map<string, string[]> {
  const slices = new Map<string, string[]>()
  for (const touch of touches) {
    const area = areaOf(touch)
    if (area !== null)
      slices.set(area, [...(slices.get(area) ?? []), touch])
  }
  return slices
}

function sharedWith(touches: readonly string[], live: readonly LiveCard[]): Correction[] {
  return touches.filter(touch => !UNSHARED_ROOTS.some(root => touch.startsWith(root))).flatMap((touch) => {
    const cards = live.filter(other => other.touches.some(entry => entryCovers(entry, touch) || entryCovers(touch, entry))).map(other => `#${other.id}`)
    return cards.length === 0 ? [] : [{ field: 'touches', was: touch, now: touch, reason: `shared with ${cards.join(', ')}: ${SHARED_REASON}` }]
  })
}

export function settleTouches(card: SettleCard, tree: SettleTree, live: readonly LiveCard[] = []): SettledTouches {
  const widening = new Widening(card.touches)
  const code = touchedCode(card, tree)
  const touched = new Set(code)
  for (const importer of importing(tree, [...new Set(code.flatMap(file => siblingsOf(tree, file)))], touched))
    widening.add(importer, IMPORTER_REASON)
  for (const helper of helpersOfCoveringTests(tree, code))
    widening.add(helper, TEST_SUPPORT_REASON)
  for (const target of namedTargets(card, tree, code))
    widening.add(target, NAMED_TARGET_REASON)
  const moduleFiles = GENERATED_FILES.moduleFiles.path
  if (createsModuleFiles(card) && tree.exists(moduleFiles))
    widening.add(moduleFiles, MODULE_FILES_REASON)
  return { touches: widening.touches, widened: widening.widened, shared: sharedWith(widening.touches, live), slices: slicesOf(card.touches) }
}

export function seamRefusal(cardId: number, settled: SettledTouches): string | null {
  if (settled.slices.size <= SEAM_AREAS)
    return null
  const slices = [...settled.slices].map(([area, files], index) => `(${index + 1}) ${area}: ${files.join(', ')}`)
  return `#${cardId} crosses the seam: its touches reach ${settled.slices.size} code areas, more than ${SEAM_AREAS} one session holds; cut it at the seam into one card per area, each with its own tests and changeset: ${slices.join('; ')}. Nothing was admitted.`
}

export function withoutSharedNotes(text: string): string {
  return text.split('\n').filter(line => !SHARED_NOTE.test(line)).join('\n')
}

export function bodyCorrections(corrections: readonly Correction[]): Correction[] {
  return corrections.filter(({ now, reason }) => !(reason.endsWith(SHARED_REASON) && underTestRoot(now)))
}

export function noteBlock(body: readonly string[], notes: readonly string[]): string[] {
  const continuesNotes = [UNCLEAR_PREFIX, CORRECTED_PREFIX].some(prefix => body.at(-1)?.startsWith(prefix))
  return notes.length === 0 || continuesNotes ? [...notes] : ['', ...notes]
}

export function withoutNotes<Card extends { corrections: Correction[] }>(card: Card): Card {
  return { ...card, corrections: card.corrections.filter(correction => correction.was !== correction.now) }
}

export function needsPersonAtAdmit(card: { corrections: Correction[] }): boolean {
  return admitCorrectionsNeedPerson(withoutNotes(card))
}
