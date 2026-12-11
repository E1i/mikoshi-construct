import type { CardEvent } from '../../src/card/grammar.js'
import type { GeneratedRow } from '../core/generated-files.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { importersOf, TestCoverage } from '../../src/card/covering-tests.js'
import { parseParkingFile } from '../../src/card/parking.js'
import { RISK_PREFIX } from '../../src/card/risk.js'
import { CARD_ADMITTED } from '../core/events.js'
import { GENERATED_FILES, GENERATED_ROWS, RATCHET_FILE } from '../core/generated-files.js'
import { CHANGESET_COMPANION, createdPaths, isRegisteredDerived, neverFollows, PREFIX_SUFFIX, reaches, withinTouches } from '../policy/touch-scope.js'
import { portGit } from '../ports/git.js'

export const OWNER_PLANS = ['owner-patch', 'owner-merge'] as const

export type OwnerPlan = typeof OWNER_PLANS[number]

export interface OwnerPlanEntry {
  path: string
  plan: OwnerPlan
}

export interface CardClosure {
  closure: string[]
  ownerPlan: OwnerPlanEntry[]
}

export interface ClosureScope {
  touches: readonly string[]
  creates: readonly string[]
  risk: string | null
}

export interface ClosureRepository {
  files: () => readonly string[]
  read: (file: string) => string | null
}

export interface Twin {
  path: string
  sources: readonly string[]
}

export const NEVER_IN_A_CLOSURE: readonly string[] = [RATCHET_FILE.path, GENERATED_FILES.knownViolations.path]

export const UNREGISTERED_TWINS: readonly Twin[] = [
  { path: 'scripts/cli/board-page/ui-version.json', sources: ['scripts/cli/board-page', 'scripts/cli/board-page.ts'] },
  { path: `tests/fixtures/cli-help${PREFIX_SUFFIX}`, sources: ['src/program.ts', 'src/commands'] },
]

export const PARITY_GROUPS: readonly (readonly string[])[] = [
  ['.claude/hooks', 'scripts/construct', 'templates/ai/claude/scripts/construct'],
]

const OWNER_PATCHED = '.claude/hooks'
const HIGH_RISK = /^R1\b/
const NAMED_PATH = /[\w.@-]+(?:\/[\w.@-]+)+\.\w+/g

export function twinsOf(rows: readonly GeneratedRow[]): Twin[] {
  return [
    ...rows.map(row => ({ path: row.path, sources: [...new Set([...row.followSources ?? [], ...row.seamSources ?? []])] })),
    ...UNREGISTERED_TWINS,
  ]
}

function followingTwins(touches: readonly string[], twins: readonly Twin[]): string[] {
  return twins.filter(twin => touches.some(touch => twin.sources.some(source => reaches(touch, source)))).map(twin => twin.path)
}

function parityCounterparts(touched: readonly string[], known: ReadonlySet<string>): string[] {
  return touched.flatMap((file) => {
    const group = PARITY_GROUPS.find(sides => sides.includes(path.posix.dirname(file)))
    if (group === undefined)
      return []
    const name = path.posix.basename(file)
    return group.map(side => `${side}/${name}`).filter(counterpart => counterpart !== file && known.has(counterpart))
  })
}

function directImporters(touched: readonly string[], importers: ReadonlyMap<string, readonly string[]>): string[] {
  return touched.flatMap(file => importers.get(file) ?? [])
}

export function riskPathsOf(risk: string | null): string[] {
  if (risk === null || !HIGH_RISK.test(risk.trim()))
    return []
  return [...risk.matchAll(NAMED_PATH)].map(match => match[0])
}

function planOf(file: string): OwnerPlan {
  return reaches(file, OWNER_PATCHED) ? 'owner-patch' : 'owner-merge'
}

function sortedUnique(paths: readonly string[]): string[] {
  return [...new Set(paths)].sort()
}

export class RepositoryIndex {
  private listed: readonly string[] | undefined
  private importing: Map<string, string[]> | undefined
  private readonly texts = new Map<string, string | null>()
  private readonly coverage: TestCoverage

  constructor(private readonly repository: ClosureRepository) {
    this.coverage = new TestCoverage(() => this.files, this.read)
  }

  readonly read = (file: string): string | null => {
    if (!this.texts.has(file))
      this.texts.set(file, this.repository.read(file))
    return this.texts.get(file) ?? null
  }

  get files(): readonly string[] {
    this.listed ??= this.repository.files()
    return this.listed
  }

  get importers(): ReadonlyMap<string, readonly string[]> {
    this.importing ??= importersOf(this.files, this.read)
    return this.importing
  }

  coveringTests(touches: readonly string[]): string[] {
    return this.coverage.of(touches)
  }
}

export function cardClosure(scope: ClosureScope, repository: ClosureRepository | RepositoryIndex, twins: readonly Twin[] = twinsOf(GENERATED_ROWS)): CardClosure {
  const index = repository instanceof RepositoryIndex ? repository : new RepositoryIndex(repository)
  const { files } = index
  const known = new Set(files)
  const created = createdPaths([...scope.creates])
  const reach = [...scope.touches, ...created]
  const touched = sortedUnique([...files.filter(file => withinTouches(file, scope.touches)), ...created])
  const followers = [
    ...followingTwins(reach, twins),
    ...(created.length > 0 ? [GENERATED_FILES.moduleFiles.path] : []),
    ...directImporters(touched, index.importers),
    ...index.coveringTests([...scope.touches]),
    ...parityCounterparts(touched, known),
    CHANGESET_COMPANION,
  ]
  const guarding = { touches: [...scope.touches], added: new Set<string>(), compositionRecords: [] }
  const riskPaths = riskPathsOf(scope.risk)
  const ownerBound = (file: string): boolean => neverFollows(file, guarding) || riskPaths.includes(file)
  const outsideTheTouches = sortedUnique(followers).filter(file => !NEVER_IN_A_CLOSURE.includes(file) && !withinTouches(file, reach))
  const ownerPlan = sortedUnique([...touched, ...outsideTheTouches].filter(ownerBound)).map(file => ({ path: file, plan: planOf(file) }))
  return { closure: outsideTheTouches.filter(file => !ownerBound(file)), ownerPlan }
}

export function closureReaches(closure: readonly string[], file: string): boolean {
  return withinTouches(file, closure)
}

export const REFUSED_BY_THE_BUS: readonly string[] = [RATCHET_FILE.path]

export function namedPathsIn(text: string): string[] {
  return sortedUnique([...text.matchAll(NAMED_PATH)].map(match => match[0]))
}

export function pathsThatOpenAWait(paths: readonly string[], scope: ClosureScope, recorded: CardClosure): string[] {
  const reach = [...scope.touches, ...createdPaths([...scope.creates]), ...recorded.closure]
  const planned = recorded.ownerPlan.map(entry => entry.path)
  return paths.filter(file => !withinTouches(file, reach) && !planned.includes(file) && !REFUSED_BY_THE_BUS.includes(file))
}

export function scopeOfBody(name: string, text: string): ClosureScope | null {
  const parsed = parseParkingFile(name, text)
  if (parsed.kind === 'refused')
    return null
  const risk = text.split('\n').find(line => line.startsWith(RISK_PREFIX))?.slice(RISK_PREFIX.length).trim() ?? null
  return { touches: parsed.parked.task.touches, creates: parsed.parked.creates, risk }
}

export function admittedWithClosure(event: CardEvent, repository: () => RepositoryIndex): CardEvent {
  const { text } = event.payload
  if (event.type !== CARD_ADMITTED || typeof text !== 'string')
    return event
  const scope = scopeOfBody(`${event.cardId}.md`, text)
  if (scope === null)
    return event
  const { closure, ownerPlan } = cardClosure(scope, repository())
  return { ...event, payload: { ...event.payload, closure, ownerPlan } }
}

function isOwnerPlanEntry(value: unknown): value is OwnerPlanEntry {
  const entry = value as Partial<OwnerPlanEntry> | null
  return typeof entry?.path === 'string' && (OWNER_PLANS as readonly unknown[]).includes(entry.plan)
}

export function recordedClosureOf(closure: unknown, ownerPlan: unknown): CardClosure | null {
  if (!Array.isArray(closure) || !closure.every(entry => typeof entry === 'string') || !Array.isArray(ownerPlan) || !ownerPlan.every(isOwnerPlanEntry))
    return null
  return { closure: [...closure] as string[], ownerPlan: [...ownerPlan] as OwnerPlanEntry[] }
}

export function closureTheAnswerFollows(recorded: CardClosure | null): string[] {
  return (recorded?.closure ?? []).filter(file => !isRegisteredDerived(file))
}

function readOrNull(file: string): string | null {
  try {
    return readFileSync(file, 'utf8')
  }
  catch {
    return null
  }
}

function listedOrNone(root: string): string[] {
  try {
    return portGit(root, ['ls-files', '--cached', '--others', '--exclude-standard']).split('\n').filter(file => file !== '')
  }
  catch {
    return []
  }
}

export function repositoryAt(root: string): ClosureRepository {
  return {
    files: () => listedOrNone(root),
    read: file => readOrNull(path.join(root, file)),
  }
}
