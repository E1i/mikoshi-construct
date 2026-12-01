import type { Matrix, MatrixMutation, MatrixResult, RunTest } from '../cli/check-matrix.js'
import type { Graph } from './layers.js'
import type { SizedBudget } from './select.js'
import type { TestWeights } from './shard.js'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { busMatrix, holdSignalsUntilRestored, MutationGuard, runMatrix, vitestRun } from '../cli/check-matrix.js'
import { readTestWeights } from './select.js'
import { weightOf } from './shard.js'

export const MUTATION_CEILING_MS = 120_000
export const RUNS_PER_MUTATION = 2
export const UNCHECKED = 'mutations unchecked'
export const SURVIVED_HEADER = 'prepush: red — a mutation on a file this change touches survived; the push does not happen. Make a test kill it in this session and run the gate again:'

export interface MutationGate { lines: string[], code: number }

export interface MutationBudget { seconds: number, weights: TestWeights }

export interface MutationGateParts {
  matrix: () => Matrix
  witnesses: readonly string[]
  changed: readonly string[]
  root: string
  runTest?: RunTest
  ceilingMs?: number
  budget?: MutationBudget
  guard?: MutationGuard
}

export interface FittedMutations { kept: MatrixMutation[], cut: MatrixMutation[], seconds: number }

const INTERRUPTED = 'the run was interrupted'

export function changedMutations(matrix: Matrix, changed: readonly string[]): Matrix {
  const touched = new Set(changed)
  const kept = (mutation: MatrixMutation) => mutation.killedBy !== null && touched.has(mutation.file)
  return { full: matrix.full, layers: matrix.layers.map(layer => ({ ...layer, mutations: layer.mutations.filter(kept) })).filter(layer => layer.mutations.length > 0), skipped: [] }
}

export function mutationSeconds(mutation: MatrixMutation, weights: TestWeights): number {
  return mutation.killedBy === null ? 0 : RUNS_PER_MUTATION * weightOf(mutation.killedBy, weights)
}

export function remainingSeconds(budget: SizedBudget | undefined): number | null {
  return budget === undefined ? null : Math.max(0, budget.limit - budget.seconds)
}

export function fitMutations(mutations: readonly MatrixMutation[], witnesses: readonly string[], budget: MutationBudget): FittedMutations {
  const named = new Set(witnesses)
  const rank = (mutation: MatrixMutation): number => mutation.killedBy !== null && named.has(mutation.killedBy) ? 0 : 1
  const ordered = mutations.map((mutation, at) => ({ mutation, at })).sort((a, b) => rank(a.mutation) - rank(b.mutation) || mutationSeconds(a.mutation, budget.weights) - mutationSeconds(b.mutation, budget.weights) || a.at - b.at)
  const kept: MatrixMutation[] = []
  const cut: MatrixMutation[] = []
  let seconds = 0
  for (const { mutation } of ordered) {
    const cost = mutationSeconds(mutation, budget.weights)
    if (seconds + cost > budget.seconds) {
      cut.push(mutation)
      continue
    }
    kept.push(mutation)
    seconds += cost
  }
  return { kept, cut, seconds }
}

function keptOnly(matrix: Matrix, kept: readonly MatrixMutation[]): Matrix {
  const chosen = new Set(kept)
  return { ...matrix, layers: matrix.layers.map(layer => ({ ...layer, mutations: layer.mutations.filter(mutation => chosen.has(mutation)) })).filter(layer => layer.mutations.length > 0) }
}

function lineOf(root: string, mutation: MatrixMutation): number | null {
  const target = path.join(root, mutation.file)
  if (mutation.find === null || !existsSync(target))
    return null
  const text = readFileSync(target, 'utf8')
  const at = text.indexOf(mutation.find)
  return at === -1 ? null : text.slice(0, at).split('\n').length
}

export function survivorLine(root: string, mutation: MatrixMutation): string {
  const line = lineOf(root, mutation)
  return `survived: ${mutation.file}:${line ?? '?'} ${mutation.operator}`
}

function unchecked(reason: string): MutationGate {
  return { lines: [`${UNCHECKED}: ${reason}`], code: 0 }
}

function ceilingMsOf(parts: MutationGateParts): number {
  return parts.ceilingMs ?? (parts.budget === undefined ? MUTATION_CEILING_MS : parts.budget.seconds * 1000)
}

async function underTheCeiling(matrix: Matrix, parts: MutationGateParts): Promise<MatrixResult[]> {
  const guard = parts.guard ?? new MutationGuard()
  const timer = setTimeout(() => guard.abandon(), ceilingMsOf(parts))
  try {
    return await runMatrix(matrix, parts.root, parts.runTest ?? vitestRun, guard)
  }
  finally {
    clearTimeout(timer)
  }
}

function cutLine(cut: readonly MatrixMutation[], budget: MutationBudget): string[] {
  return cut.length === 0 ? [] : [`${UNCHECKED}: ${cut.length} mutations on the changed files did not fit the ${Math.round(budget.seconds)} s the session gate's budget leaves after its tests; review checks them`]
}

function fitted(matrix: Matrix, parts: MutationGateParts): { matrix: Matrix, cut: string[] } {
  const mutations = matrix.layers.flatMap(layer => layer.mutations)
  if (parts.budget === undefined)
    return { matrix, cut: [] }
  const fit = fitMutations(mutations, parts.witnesses, parts.budget)
  return { matrix: keptOnly(matrix, fit.kept), cut: cutLine(fit.cut, parts.budget) }
}

export async function mutationGate(parts: MutationGateParts): Promise<MutationGate> {
  let built: Matrix
  try {
    built = parts.matrix()
  }
  catch (error) {
    return unchecked(`the check catalog could not be read: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (built.full !== null)
    return unchecked(`the change reaches a full run (${built.full}), which has no layered mutations`)
  const { matrix, cut } = fitted(changedMutations(built, parts.changed), parts)
  const mutations = matrix.layers.flatMap(layer => layer.mutations)
  if (mutations.length === 0)
    return { lines: cut, code: 0 }
  const results = await underTheCeiling(matrix, parts)
  const survivors = results.filter(result => result.outcome === 'survived').map(result => survivorLine(parts.root, result.mutation))
  const ceiling = results.some(result => result.why === INTERRUPTED)
    ? [`${UNCHECKED}: the ${mutations.length} mutations on the changed files did not fit under ${Math.round(ceilingMsOf(parts) / 1000)} s; review checks them`]
    : []
  if (survivors.length > 0)
    return { lines: [SURVIVED_HEADER, ...survivors, ...cut, ...ceiling], code: 1 }
  return { lines: [...cut, ...ceiling], code: 0 }
}

export async function processMutationGate(changed: readonly string[], graph: Graph, witnesses: readonly string[], seconds: number | null, testText: (test: string) => string, root: string): Promise<MutationGate> {
  const guard = new MutationGuard()
  holdSignalsUntilRestored(guard)
  const budget = seconds === null ? {} : { budget: { seconds, weights: readTestWeights(root) } }
  return mutationGate({ matrix: () => busMatrix(changed, graph, testText), witnesses, changed, root, guard, ...budget })
}
