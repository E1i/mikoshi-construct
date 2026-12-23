import type { Graph } from './layers.js'
import type { Mutant, MutantGenerator } from './mutants/generate.js'
import type { MutantResult, MutantTask } from './mutants/run.js'
import type { SizedBudget } from './select.js'
import type { TestWeights } from './shard.js'
import { messageOf } from '../core/errors.js'
import { FACTORY_FOLDERS, FACTORY_ROOT } from '../core/factory-paths.js'
import { generatorOf } from '../core/generated-files.js'
import { isTest, reverseGraph } from './layers.js'
import { applied, DROP_BRANCH, DROP_OPTIONAL_GROUP } from './mutants/generate.js'
import { budgetOf } from './select.js'
import { weightOf } from './shard.js'

export const UNCHECKED = 'mutations unchecked'
export const SURVIVED_HEADER = 'prepush: mutations survived — no test file that loads the changed code kills them. They do not hold the push. Make a test kill them in this session, and list every survived line that is left word for word in the body of the pull request:'

export interface GateMutation { readonly file: string, readonly killedBy: string | null, readonly find: string | null, readonly replacement: string | null, readonly operator: string }

export interface GateMatrix { readonly full: string | null, readonly layers: readonly { readonly mutations: readonly GateMutation[] }[] }

export interface TestsOfFile { screen: readonly string[], confirm: readonly string[] }

export type ChangedCode = ReadonlyMap<string, ReadonlySet<number>>

export interface MutationGateParts {
  changed: ChangedCode
  read: (file: string) => string
  generator: Pick<MutantGenerator, 'mutantsOf' | 'mutantAt'>
  catalog: () => GateMatrix
  testsOf: (file: string, killedBy?: string | null) => TestsOfFile
  weights: TestWeights
  run: (tasks: readonly MutantTask[]) => Promise<MutantResult[]>
}

export interface MutatedChange { changed: readonly string[], base: string, graph: Graph, witnesses: readonly string[], seconds: number }

export type MutationsOfChange = (change: MutatedChange) => Promise<string[]>

export interface MutationStepParts {
  mutations?: MutationsOfChange
  log: (line: string) => void
}

interface Candidate { file: string, mutant: Mutant, tests: TestsOfFile, rank: number }
interface Judged { candidate: Candidate, result: MutantResult }

const MUTATED_CODE = new RegExp(`^(?:${FACTORY_ROOT}|src)/.+\\.[cm]?[jt]s$`)
const DECLARATIONS_ONLY = /\.d\.[cm]?ts$/
const CATALOG_RANK = 2
const SHOWN_CHARACTERS = 80
const REGEX_LOSSES: Readonly<Record<string, string>> = { [DROP_BRANCH]: 'the branches', [DROP_OPTIONAL_GROUP]: 'the optional groups' }

export function isMutated(file: string): boolean {
  return MUTATED_CODE.test(file) && !DECLARATIONS_ONLY.test(file) && !isTest(file) && !file.startsWith(`${FACTORY_FOLDERS.tests[0]}/`) && generatorOf(file) === null
}

export function remainingSeconds(size: string | undefined, planned: SizedBudget | undefined, measuredSeconds: number): number {
  return Math.max(0, budgetOf(size) - Math.min(planned?.seconds ?? measuredSeconds, measuredSeconds))
}

function reachedFrom(test: string, graph: Graph): Set<string> {
  const reached = new Set([test])
  for (const file of reached)
    graph.get(file)?.forEach(target => reached.add(target))
  return reached
}

export function testsOfChange(graph: Graph, witnesses: readonly string[], leftOut: readonly string[]): MutationGateParts['testsOf'] {
  const importers = reverseGraph(graph)
  const runs = (test: string): boolean => graph.has(test) && !leftOut.includes(test)
  const reached = new Map([...new Set(witnesses)].filter(runs).map(test => [test, reachedFrom(test, graph)]))
  return (file, killedBy = null) => {
    const screen = [...reached].filter(([, files]) => files.has(file)).map(([test]) => test).sort()
    const whole = [...importers.get(file) ?? [], killedBy ?? file].filter(test => isTest(test) && runs(test))
    return { screen, confirm: [...new Set([...screen, ...whole])].sort() }
  }
}

function clipped(text: string): string {
  const line = text.replaceAll(/\s+/g, ' ').trim()
  return line.length > SHOWN_CHARACTERS ? `${line.slice(0, SHOWN_CHARACTERS)}…` : line
}

function placeOf({ file, mutant }: Candidate): string {
  return `${file}:${mutant.line} ${mutant.operator}`
}

function gapOf({ file, mutant }: Candidate): string {
  return `${file}:${mutant.gap.start}-${mutant.gap.end}`
}

function lossesOf(candidates: readonly Candidate[]): string {
  const regex = Object.entries(REGEX_LOSSES).flatMap(([operator, name]) => {
    const lost = candidates.filter(({ mutant }) => mutant.operator === operator).map(({ mutant }) => clipped(mutant.was.replace(/^\||\|$/, '')))
    return lost.length === 0 ? [] : [`${name} ${lost.join(' ¦ ')}`]
  })
  const code = candidates.filter(({ mutant }) => REGEX_LOSSES[mutant.operator] === undefined).map(({ mutant }) => `${mutant.operator} (${clipped(mutant.was)} → ${clipped(mutant.text)})`)
  return [...(regex.length === 0 ? [] : [`the regular expression without ${regex.join(' and ')}`]), ...code].join('; ')
}

function survivedLines(judged: readonly Judged[]): string[] {
  const gaps = new Map<string, Judged[]>()
  for (const entry of judged)
    gaps.set(gapOf(entry.candidate), [...gaps.get(gapOf(entry.candidate)) ?? [], entry])
  return [...gaps.values()].flatMap((gap) => {
    const confirmed = gap.filter(({ result }) => result.outcome === 'survived').map(({ candidate }) => candidate)
    if (confirmed.length === 0)
      return []
    const unconfirmed = gap.filter(({ result }) => result.outcome === 'unchecked' && result.screened).map(({ candidate }) => candidate)
    const rest = unconfirmed.length === 0 ? '' : `; the witnesses do not kill these either, and the whole test files did not judge them: ${lossesOf(unconfirmed)}`
    return [`survived: ${confirmed[0]!.file}:${Math.min(...confirmed.map(({ mutant }) => mutant.line))} ${lossesOf(confirmed)}${rest}`]
  })
}

function generated(parts: MutationGateParts): Candidate[] {
  const candidates = [...parts.changed].flatMap(([file, lines]) => {
    const tests = parts.testsOf(file)
    return parts.generator.mutantsOf(parts.read(file), lines).map((mutant): Candidate => ({ file, mutant, tests, rank: mutant.kind === 'code' ? 0 : 1 }))
  })
  return candidates.sort((a, b) => a.rank - b.rank)
}

function catalogued(parts: MutationGateParts): { candidates: Candidate[], unchecked: string[], notes: string[] } {
  let matrix: GateMatrix
  try {
    matrix = parts.catalog()
  }
  catch (error) {
    return { candidates: [], unchecked: [], notes: [`${UNCHECKED}: the check catalog could not be read: ${messageOf(error)}`] }
  }
  if (matrix.full !== null)
    return { candidates: [], unchecked: [], notes: [`${UNCHECKED}: the change reaches a full run (${matrix.full}), which has no layered mutations of the check catalog`] }
  const candidates: Candidate[] = []
  const unchecked: string[] = []
  for (const { file, killedBy, find, replacement, operator } of matrix.layers.flatMap(layer => layer.mutations)) {
    if (killedBy === null || find === null || replacement === null || !parts.changed.has(file))
      continue
    const source = parts.read(file)
    if (find === '' || source.split(find).length !== 2) {
      unchecked.push(`${file}:? ${operator} — the find text of the check catalog does not occur exactly once`)
      continue
    }
    const start = source.indexOf(find)
    const mutant = parts.generator.mutantAt(source, { operator, start, end: start + find.length, text: replacement })
    candidates.push({ file, mutant, tests: parts.testsOf(file, killedBy), rank: CATALOG_RANK })
  }
  return { candidates, unchecked, notes: [] }
}

function taskOf(candidate: Candidate, parts: MutationGateParts): MutantTask {
  const { file, mutant, tests, rank } = candidate
  return { file, code: applied(parts.read(file), mutant), gap: gapOf(candidate), rank, cost: tests.confirm.reduce((sum, test) => sum + weightOf(test, parts.weights), 0), ...tests }
}

export async function mutationGate(parts: MutationGateParts): Promise<string[]> {
  const catalog = catalogued(parts)
  const candidates = [...generated(parts), ...catalog.candidates]
  const results = await parts.run(candidates.map(candidate => taskOf(candidate, parts)))
  const judged = candidates.map((candidate, at): Judged => ({ candidate, result: results[at]! }))
  const survived = survivedLines(judged)
  const unchecked = [
    ...judged.filter(({ result }) => result.outcome === 'unchecked').map(({ candidate, result }) => `${placeOf(candidate)}${result.why === null ? '' : ` — ${result.why}`}`),
    ...catalog.unchecked,
  ]
  return [
    ...(survived.length === 0 ? [] : [SURVIVED_HEADER, ...survived]),
    ...(unchecked.length === 0 ? [] : [`${UNCHECKED}: ${unchecked.length}`, ...unchecked]),
    ...catalog.notes,
  ]
}

async function linesOf(mutations: MutationsOfChange, change: MutatedChange): Promise<string[]> {
  try {
    return await mutations(change)
  }
  catch (error) {
    return [`${UNCHECKED}: the mutation step fell: ${messageOf(error)}`]
  }
}

export async function mutationStep(change: Omit<MutatedChange, 'witnesses'>, card: { witnesses: readonly string[] } | null, parts: MutationStepParts): Promise<void> {
  if (card === null || parts.mutations === undefined)
    return
  const lines = await linesOf(parts.mutations, { ...change, witnesses: card.witnesses })
  if (lines.length > 0)
    parts.log(lines.join('\n'))
}
