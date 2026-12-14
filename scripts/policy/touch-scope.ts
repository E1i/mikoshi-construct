import type { DerivedReading, DerivedRegistry, DerivedVerdict } from './derived-files.js'
import type { PlacementGraph } from './placement-growth.js'
import { FACTORY_FOLDERS, FACTORY_NAMED, GENERATED_FILES, RATCHET_FILE } from '../core/factory-paths.js'
import { UNREGISTERED_TWINS } from '../core/generated-files.js'
import { allowancesOf, cardAllowancesIn, derivedGrowthLine, derivedRefusalLine, isDerived, judgeDerived, removesEntriesOnly, unallowedGrowth } from './derived-files.js'
import { placementGraphOf } from './placement-growth.js'

export type { DerivedReading, GrownDerived, RefusedDerived } from './derived-files.js'
export { allowancesOf, cardAllowancesIn, derivedGrowthLine, derivedRefusalLine, removesEntriesOnly, unallowedGrowth }
export { boundaryRowsOf, placementGraphOf, placementGrowth } from './placement-growth.js'

export type ConceptTexts = Readonly<Record<string, string>>

const PLACEMENT_SECTION = 'modules'
const CONCEPT_FILE = /^(?<name>[\w.-]+?)(?:~[^.]*)?\.(?<kind>jsonl?)$/
const RECORDS_KIND = 'jsonl'

type ConceptObject = Record<string, unknown>

function isConceptObject(value: unknown): value is ConceptObject {
  return value != null && typeof value === 'object' && !Array.isArray(value)
}

function conceptValue(kind: string, text: string): unknown {
  if (kind !== RECORDS_KIND)
    return JSON.parse(text)
  const lines = text.split('\n').filter(line => line !== '')
  return Object.fromEntries(lines.map((line) => {
    const { key, value } = JSON.parse(line) as { key: string, value: unknown }
    return [key, value]
  }))
}

function sectionConcepts(concepts: ConceptTexts, section: string): Array<{ segments: string[], value: unknown }> {
  return Object.entries(concepts).flatMap(([file, text]) => {
    const groups = CONCEPT_FILE.exec(file)?.groups
    const [head, ...segments] = groups?.name?.split('.') ?? []
    return groups === undefined || head !== section ? [] : [{ segments, value: conceptValue(groups.kind!, text) }]
  }).sort((left, right) => left.segments.length - right.segments.length)
}

function placeConcept(target: ConceptObject, segments: readonly string[], value: unknown): void {
  const [head, ...rest] = segments
  if (head === undefined) {
    if (!isConceptObject(value))
      throw new TypeError('a concept file at the root of its section holds no object')
    Object.assign(target, value)
    return
  }
  if (rest.length === 0 && !isConceptObject(value)) {
    target[head] = value
    return
  }
  const held = target[head]
  const next = isConceptObject(held) ? held : {}
  target[head] = next
  placeConcept(next, rest, value)
}

export function placementGraphOfConcepts(concepts: ConceptTexts): PlacementGraph | null {
  const section: ConceptObject = {}
  try {
    for (const { segments, value } of sectionConcepts(concepts, PLACEMENT_SECTION))
      placeConcept(section, segments, value)
  }
  catch {
    return null
  }
  return placementGraphOf(JSON.stringify({ [PLACEMENT_SECTION]: section }))
}

export const PREFIX_SUFFIX = '/**'
export const CHANGESET_COMPANION = `.changeset${PREFIX_SUFFIX}`
export const OWNER_MERGES = 'architecture/owner-merges.md'
export const COMPOSITION_ROOT = 'architecture/composition'
export const LAYER_ENTRY_PREFIX = 'layer:'
export const TEST_ROOTS = ['tests', FACTORY_FOLDERS.tests[0]]
export const CREATES_KINDS = ['ghosts', 'plain'] as const

export type CreatesKind = typeof CREATES_KINDS[number]

export type ParsedCreatesEntry = { kind: 'created', path: string, fileKind: CreatesKind | null } | { kind: 'refused', reason: string }

export const FACTORY_MANIFEST: readonly string[] = [
  '.claude/agents/brief.md',
  '.claude/agents/review.md',
  '.claude/agents/scan.md',
  '.claude/skills/probe/SKILL.md',
  '.claude/eddies.json',
  '.claude/settings.json',
  'architecture/decisions/window-allow-merge.md',
  OWNER_MERGES,
  'scripts/construct/check-acceptance.mjs',
  'scripts/construct/eddies.mjs',
  'scripts/construct/eddies-measure.mjs',
  'scripts/construct/environment-print.mjs',
  'scripts/construct/shell-parser.mjs',
  'scripts/construct/window-heartbeat.mjs',
  'scripts/construct/window-hooks.mjs',
]

const LADDER = 'the ladder mechanism a task runs on'
const APPROVAL_RULES = 'the rules by which a brief is approved'
const FOREIGN_WRITE = 'what attach, sync or detach write into another repository'
const CARRIERS = 'the registration of the carriers attach delivers'
export const SECURITY_REASON = 'a security invariant'
export const FACTORY_REASON = 'the factory mechanism that decides on closing, merging and admitting a task'
const PUBLISH = 'a publish, which cannot be unpublished'
const ALWAYS_HIGH = 'always high: the composition models, the lint policy and who merges'

const CORE: readonly (readonly [string, string])[] = [
  ['.claude/skills/implement', LADDER],
  ['.claude/agents', LADDER],
  ['scripts/construct', LADDER],
  [FACTORY_NAMED.ghostsApproval, LADDER],
  [FACTORY_NAMED.ghostsHashing, LADDER],
  [FACTORY_NAMED.ghostsLaunch, LADDER],
  [FACTORY_NAMED.ghostsApprove, APPROVAL_RULES],
  ['architecture/decisions/0053-morse-approves-a-brief-the-risk-matrix-does-not-reserve-for-the-owner.md', APPROVAL_RULES],
  ['architecture/decisions/0058-morse-approves-a-brief-of-every-risk.md', APPROVAL_RULES],
  ['templates/ai/claude/_claude/skills/implement', LADDER],
  ['templates/ai/claude/_claude/agents', LADDER],
  ['templates/ai/claude/scripts/construct', LADDER],
  ['templates', FOREIGN_WRITE],
  ['src/materialize', FOREIGN_WRITE],
  ['src/sync', FOREIGN_WRITE],
  ['src/manifest.ts', FOREIGN_WRITE],
  ['src/presets', CARRIERS],
  ['src/commands/attach', FOREIGN_WRITE],
  ['src/commands/sync', FOREIGN_WRITE],
  ['src/commands/detach', FOREIGN_WRITE],
  ['scripts/attach', CARRIERS],
  ['architecture/security-invariants.md', SECURITY_REASON],
  ['.changeset/config.json', PUBLISH],
  ['scripts/release', PUBLISH],
  ['.github/workflows', PUBLISH],
  [COMPOSITION_ROOT, ALWAYS_HIGH],
  ['eslint.config.mjs', ALWAYS_HIGH],
  [OWNER_MERGES, ALWAYS_HIGH],
  [FACTORY_NAMED.busQueue, FACTORY_REASON],
  [FACTORY_NAMED.busAdmissions, FACTORY_REASON],
  [FACTORY_NAMED.busCloseExecutor, FACTORY_REASON],
  [FACTORY_NAMED.busMergeExecutor, FACTORY_REASON],
  [FACTORY_NAMED.busRoundLimitDecision, FACTORY_REASON],
  [FACTORY_NAMED.busUpdateDone, FACTORY_REASON],
]

const CREATES_ENTRY = /^(\S+)(?: \((\S+)\))?$/
const WORD_BOUNDARY = /[\s,;:()[\]"'`?!<>]+/
const TRAILING_DOTS = /\.+$/
const FILE_EXTENSION = /\.[a-z][\w-]*$/i
const TEST_FILE = /\.test\.ts$/
const WORKSPACE_TEST_ROOT = /^(?:apps|packages)\/[^/]+\/tests\//
const TEMPLATE_GROUP_FILE = /^templates\/(?:base|harness|attach|ai\/[^/]+|stacks\/[^/]+|presets\/[^/]+\/[^/]+)\/(.+)$/
const DOT_SEGMENT = /(^|\/)_/g
const RENDERED_SUFFIX = /(?:\.existing)?\.eta$/
const CHANGESET_FILE = /^\.changeset\/(?!readme\.md$)[^/]+\.md$/i
const SECURITY_PATHS = ['architecture/security-invariants.md', '.gitleaks.toml', '.github/workflows']
const NEVER_FOLLOWING = ['.claude', OWNER_MERGES, ...SECURITY_PATHS]
const GENERATED_PATHS: readonly string[] = [RATCHET_FILE.path, ...Object.values(GENERATED_FILES).map(row => row.path)]

export interface CompositionRecord {
  id: string
  doc: string
  nodes: readonly { path?: string }[]
}

export const KNOWN_VIOLATIONS = '.dependency-cruiser-known-violations.json'
const HUNK_HEADER = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/
const NO_NEWLINE_MARK = '\\'

export interface FollowingReach {
  touches: readonly string[]
  added: ReadonlySet<string>
  compositionRecords: readonly CompositionRecord[]
}

export const DERIVED_REGISTRY: DerivedRegistry = {
  rows: [...Object.values(GENERATED_FILES), RATCHET_FILE],
  moduleDeclarations: 'declarations/modules',
  declarationSuffix: '.json',
  moduleFiles: GENERATED_FILES.moduleFiles.path,
}

export function isRegisteredDerived(file: string): boolean {
  return isDerived(DERIVED_REGISTRY, file)
}

export function isMeasuredDerived(file: string): boolean {
  return DERIVED_REGISTRY.rows.some(row => row.path === file && row.measure === true)
}

export function derivedVerdictOf(files: readonly string[], reading: DerivedReading): DerivedVerdict {
  return judgeDerived(DERIVED_REGISTRY, files, reading)
}

export interface DerivedHold {
  kind: 'refused' | 'grown'
  detail: string
}

export function derivedHoldOf(scope: { touches: readonly string[], creates: readonly string[] }, files: readonly string[], reading: () => DerivedReading | null, allowances: () => readonly string[] = () => []): DerivedHold | null {
  const derived = pathsOutside(scope.touches, scope.creates, files).filter(isRegisteredDerived)
  if (derived.length === 0)
    return null
  const read = reading()
  if (read === null)
    return { kind: 'refused', detail: `no card tree to rerun the generators of ${derived.join(', ')} on, so they are not shown to be derived` }
  const verdict = derivedVerdictOf(derived, read)
  if (verdict.refused.length > 0)
    return { kind: 'refused', detail: derivedRefusalLine(verdict.refused) }
  const grown = verdict.grown.length === 0 ? [] : unallowedGrowth(verdict.grown, allowances())
  return grown.length === 0 ? null : { kind: 'grown', detail: derivedGrowthLine(grown) }
}

export interface TwinTree {
  drop: (files: readonly string[]) => void
  reading: () => DerivedReading | null
  write: (file: string, text: string | null) => void
}

export type RefusedTwinAnswer
  = | { kind: 'owner' }
    | { kind: 'regenerated', files: string[], rest: string[] }
    | { kind: 'window', twins: string[], sources: string[], detail: string }

function capturingRerun(read: DerivedReading, captured: Map<string, string | null>): DerivedReading {
  return {
    ...read,
    rerun: (command, outputs) => {
      const rerun = read.rerun(command, outputs)
      if (rerun.kind === 'ran')
        rerun.outputs.forEach((text, file) => captured.set(file, text))
      return rerun
    },
  }
}

function unconvergedTwins(twins: readonly string[], tree: TwinTree): string | null {
  tree.drop(twins)
  const read = tree.reading()
  if (read === null)
    return `no card tree to rerun the generators of ${twins.join(', ')} on`
  const captured = new Map<string, string | null>()
  const first = derivedVerdictOf(twins, capturingRerun(read, captured))
  const unrun = twins.filter(file => !captured.has(file))
  if (unrun.length > 0)
    return derivedRefusalLine(first.refused.filter(each => unrun.includes(each.file)))
  twins.forEach(file => tree.write(file, captured.get(file) ?? null))
  const refused = derivedVerdictOf(twins, read).refused
  return refused.length === 0 ? null : derivedRefusalLine(refused)
}

export function refusedTwinAnswer(refused: readonly string[], scope: { touches: readonly string[], creates: readonly string[] }, tree: TwinTree, changed: readonly string[]): RefusedTwinAnswer {
  const twins = refused.filter(isRegisteredDerived)
  if (twins.length === 0 || twins.some(isMeasuredDerived))
    return { kind: 'owner' }
  const detail = unconvergedTwins(twins, tree)
  if (detail !== null)
    return { kind: 'window', twins, sources: twinSourcesOutside(scope, twins, changed), detail }
  return { kind: 'regenerated', files: twins, rest: refused.filter(file => !isRegisteredDerived(file)) }
}

export function twinSourcesOutside(scope: { touches: readonly string[], creates: readonly string[] }, twins: readonly string[], changed: readonly string[]): string[] {
  const roots = Object.values(GENERATED_FILES).filter(row => twins.includes(row.path)).flatMap(row => row.followSources ?? [])
  const changedSources = changed.filter(file => !isRegisteredDerived(file) && roots.some(root => under(file, root)))
  return pathsOutside(scope.touches, scope.creates, changedSources.length > 0 ? changedSources : [...new Set(roots)])
}

export function textBeforePatch(after: string, patch: string): string | null {
  const lines = after.split('\n')
  const before: string[] = []
  let next = 0
  for (const line of patch.split('\n')) {
    const header = HUNK_HEADER.exec(line)
    if (header !== null) {
      const start = Number(header[1]) - (header[2] === '0' ? 0 : 1)
      if (start < next)
        return null
      before.push(...lines.slice(next, start))
      next = start
    }
    else if (line.startsWith('-')) {
      before.push(line.slice(1))
    }
    else if (line.startsWith('+') || line.startsWith(' ')) {
      if (lines[next] !== line.slice(1))
        return null
      if (line.startsWith(' '))
        before.push(line.slice(1))
      next += 1
    }
    else if (line !== '' && !line.startsWith(NO_NEWLINE_MARK)) {
      return null
    }
  }
  return [...before, ...lines.slice(next)].join('\n')
}

export interface FollowingRow {
  kind: string
  follows: (file: string, reach: FollowingReach) => boolean
}

export function parseCreatesEntry(entry: string): ParsedCreatesEntry {
  const found = CREATES_ENTRY.exec(entry.trim())
  if (found === null)
    return { kind: 'refused', reason: `creates entry '${entry.trim()}' is '<path>' or '<path> (<kind>)', the kind one of ${CREATES_KINDS.join(', ')}` }
  const [, path, fileKind] = found as unknown as [string, string, string | undefined]
  if (fileKind !== undefined && !(CREATES_KINDS as readonly string[]).includes(fileKind))
    return { kind: 'refused', reason: `creates entry '${entry.trim()}' names kind '${fileKind}', not one of ${CREATES_KINDS.join(', ')}` }
  return { kind: 'created', path, fileKind: (fileKind ?? null) as CreatesKind | null }
}

export function createdPaths(entries: readonly string[]): string[] {
  return entries.flatMap((entry) => {
    const parsed = parseCreatesEntry(entry)
    return parsed.kind === 'created' ? [parsed.path] : []
  })
}

export function isLayerEntry(entry: string): boolean {
  return entry.startsWith(LAYER_ENTRY_PREFIX)
}

export function layerNamedBy(entry: string): string {
  return entry.slice(LAYER_ENTRY_PREFIX.length)
}

export function entryScope(entry: string): { path: string, prefix: boolean } {
  return entry.endsWith(PREFIX_SUFFIX) ? { path: entry.slice(0, -PREFIX_SUFFIX.length), prefix: true } : { path: entry, prefix: false }
}

export function scopePath(entry: string): string {
  return entryScope(entry).path
}

export function under(path: string, root: string): boolean {
  return path === root || path.startsWith(`${root}/`)
}

export function entryUnder(entry: string, root: string): boolean {
  return under(scopePath(entry), root)
}

export function reaches(entry: string, root: string): boolean {
  const scope = entryScope(entry)
  return under(scope.path, root) || (scope.prefix && under(root, scope.path))
}

export function entryCovers(touch: string, companion: string): boolean {
  return touch === companion || (touch.endsWith(PREFIX_SUFFIX) && entryUnder(companion, scopePath(touch)))
}

export function coreReasonOf(touch: string): string | undefined {
  return touch === CHANGESET_COMPANION ? undefined : CORE.find(([root]) => reaches(touch, root))?.[1]
}

export function isTest(file: string): boolean {
  return TEST_FILE.test(file) && TEST_ROOTS.some(root => file.startsWith(`${root}/`))
}

export function coversByImport(file: string): boolean {
  return isTest(file) || (TEST_FILE.test(file) && WORKSPACE_TEST_ROOT.test(file))
}

export function isTestScope(entry: string): boolean {
  if (isLayerEntry(entry))
    return true
  if (!entry.endsWith(PREFIX_SUFFIX))
    return coversByImport(entry)
  const scope = `${entry.slice(0, -PREFIX_SUFFIX.length)}/`
  return TEST_ROOTS.some(root => scope.startsWith(`${root}/`)) || WORKSPACE_TEST_ROOT.test(scope)
}

export function withinTouches(file: string, touches: readonly string[]): boolean {
  return touches.some(entry => entry.endsWith(PREFIX_SUFFIX)
    ? file.startsWith(`${entry.slice(0, -PREFIX_SUFFIX.length)}/`)
    : file === entry)
}

export function narrowestMask(file: string, masks: readonly string[]): string | undefined {
  return masks.filter(mask => withinTouches(file, [mask])).sort((a, b) => b.length - a.length)[0]
}

export function runsCover(file: string, runs: readonly string[]): boolean {
  return coversByImport(file) && withinTouches(file, runs)
}

export function pathsIn(text: string): string[] {
  return [...new Set(text.split(WORD_BOUNDARY).map(word => word.replace(TRAILING_DOTS, '')).filter(word => word.includes('/') || FILE_EXTENSION.test(word)))]
}

export function pathsOutside(touches: readonly string[], creates: readonly string[], paths: readonly string[]): string[] {
  const reach = [...touches, ...createdPaths(creates)]
  return paths.filter(file => !withinTouches(file, reach))
}

function reachesAny(touches: readonly string[], roots: readonly string[]): boolean {
  return touches.some(touch => roots.some(root => entryUnder(touch, root) || (touch.endsWith(PREFIX_SUFFIX) && entryUnder(root, scopePath(touch)))))
}

export function rootCopyOf(entry: string): string | null {
  const copy = TEMPLATE_GROUP_FILE.exec(scopePath(entry))?.[1]
  if (copy === undefined)
    return null
  const rendered = copy.replace(DOT_SEGMENT, '$1.')
  return entry.endsWith(PREFIX_SUFFIX) ? `${rendered}${PREFIX_SUFFIX}` : rendered.replace(RENDERED_SUFFIX, '')
}

function generatedFrom(generated: string, sources: readonly string[]): FollowingRow['follows'] {
  return (file, reach) => file === generated && reachesAny(reach.touches, sources)
}

function reachedRecordFollows(file: string, reach: FollowingReach): boolean {
  return reach.compositionRecords.some(record => (file === `${COMPOSITION_ROOT}/${record.id}.yaml` || file === record.doc)
    && reachesAny(reach.touches, record.nodes.flatMap(node => node.path ?? [])))
}

export function isTestOrGenerated(file: string): boolean {
  return isTestScope(file) || GENERATED_PATHS.includes(file)
}

export function neverFollows(file: string, reach: FollowingReach): boolean {
  if (entryUnder(file, COMPOSITION_ROOT) && reachedRecordFollows(file, reach))
    return false
  return NEVER_FOLLOWING.some(root => entryUnder(file, root)) || coreReasonOf(file) !== undefined
}

export const FOLLOWING_TABLE: readonly FollowingRow[] = [
  { kind: 'the card\'s changeset', follows: (file, reach) => CHANGESET_FILE.test(file) && reach.added.has(file) },
  { kind: 'the command surface', follows: generatedFrom(GENERATED_FILES.surface.path, GENERATED_FILES.surface.followSources) },
  { kind: 'the factory contract', follows: generatedFrom(GENERATED_FILES.factory.path, GENERATED_FILES.factory.followSources) },
  { kind: 'the add population', follows: generatedFrom(GENERATED_FILES.addPopulation.path, GENERATED_FILES.addPopulation.followSources) },
  { kind: 'the self-hosting drift list', follows: generatedFrom(GENERATED_FILES.selfHostingDrift.path, GENERATED_FILES.selfHostingDrift.followSources) },
  { kind: 'a root self-hosting copy', follows: (file, reach) => reach.touches.some((touch) => {
    const copy = rootCopyOf(touch)
    return copy !== null && entryCovers(copy, file)
  }) },
  { kind: 'an unregistered twin of a reached source', follows: (file, reach) => UNREGISTERED_TWINS.some(twin => entryCovers(twin.path, file) && reachesAny(reach.touches, twin.sources)) },
  { kind: 'a composition record and its document', follows: reachedRecordFollows },
  { kind: 'a test or a generated file', follows: (file, reach) => isTestOrGenerated(file) && !neverFollows(file, reach) },
]

export function followsTouches(file: string, reach: FollowingReach): boolean {
  return FOLLOWING_TABLE.some(row => row.follows(file, reach))
}
