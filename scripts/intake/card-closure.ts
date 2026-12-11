import type { GeneratedRow } from '../core/generated-files.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { coveringTests, importersOf } from '../../src/card/covering-tests.js'
import { GENERATED_FILES, GENERATED_ROWS, RATCHET_FILE } from '../core/generated-files.js'
import { CHANGESET_COMPANION, createdPaths, neverFollows, PREFIX_SUFFIX, reaches, withinTouches } from '../policy/touch-scope.js'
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

export function cardClosure(scope: ClosureScope, repository: ClosureRepository, twins: readonly Twin[] = twinsOf(GENERATED_ROWS)): CardClosure {
  const files = repository.files()
  const known = new Set(files)
  const created = createdPaths([...scope.creates])
  const reach = [...scope.touches, ...created]
  const touched = sortedUnique([...files.filter(file => withinTouches(file, scope.touches)), ...created])
  const importers = importersOf(files, repository.read)
  const followers = [
    ...followingTwins(reach, twins),
    ...(created.length > 0 ? [GENERATED_FILES.moduleFiles.path] : []),
    ...directImporters(touched, importers),
    ...coveringTests([...scope.touches], files, importers, repository.read),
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

function readOrNull(file: string): string | null {
  try {
    return readFileSync(file, 'utf8')
  }
  catch {
    return null
  }
}

export function repositoryAt(root: string): ClosureRepository {
  return {
    files: () => portGit(root, ['ls-files', '--cached', '--others', '--exclude-standard']).split('\n').filter(file => file !== ''),
    read: file => readOrNull(path.join(root, file)),
  }
}
