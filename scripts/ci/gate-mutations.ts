import type { Graph } from './layers.js'
import type { SizedBudget } from './select.js'
import type { TestWeights } from './shard.js'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { weightOf } from './shard.js'

export const MUTATION_CEILING_MS = 120_000
export const RUNS_PER_MUTATION = 2
export const UNCHECKED = 'mutations unchecked'
export const INTERRUPTED = 'the run was interrupted'
export const SURVIVED_HEADER = 'prepush: red — a mutation on a file this change touches survived; the push does not happen. Make a test kill it in this session and run the gate again:'

export interface MutationGate { lines: string[], code: number }

export interface MutationBudget { seconds: number, weights: TestWeights }

export interface GateMutation { readonly file: string, readonly killedBy: string | null, readonly find: string | null, readonly operator: string }

export interface GateMatrix<M extends GateMutation> { readonly full: string | null, readonly layers: readonly { readonly mutations: readonly M[] }[] }

export interface GateResult<M extends GateMutation> { mutation: M, outcome: string, why: string | null }

export type MutationRunner<M extends GateMutation> = (mutations: readonly M[], ceilingMs: number) => Promise<GateResult<M>[]>

export interface MutationGateParts<M extends GateMutation> {
  matrix: () => GateMatrix<M>
  run: MutationRunner<M>
  witnesses: readonly string[]
  changed: readonly string[]
  root: string
  ceilingMs?: number
  budget?: MutationBudget
}

export type MutationsOfChange = (changed: readonly string[], graph: Graph, witnesses: readonly string[], seconds: number | null) => Promise<MutationGate>

export interface MutationStepParts {
  mutations?: MutationsOfChange
  log: (line: string) => void
}

export interface FittedMutations<M extends GateMutation> { kept: M[], cut: M[], seconds: number }

export function changedMutations<M extends GateMutation>(matrix: GateMatrix<M>, changed: readonly string[]): M[] {
  const touched = new Set(changed)
  return matrix.layers.flatMap(layer => layer.mutations).filter(mutation => mutation.killedBy !== null && touched.has(mutation.file))
}

export function mutationSeconds(mutation: GateMutation, weights: TestWeights): number {
  return mutation.killedBy === null ? 0 : RUNS_PER_MUTATION * weightOf(mutation.killedBy, weights)
}

export function remainingSeconds(budget: SizedBudget | undefined): number | null {
  return budget === undefined ? null : Math.max(0, budget.limit - budget.seconds)
}

export function fitMutations<M extends GateMutation>(mutations: readonly M[], witnesses: readonly string[], budget: MutationBudget): FittedMutations<M> {
  const named = new Set(witnesses)
  const rank = (mutation: M): number => mutation.killedBy !== null && named.has(mutation.killedBy) ? 0 : 1
  const ordered = mutations.map((mutation, at) => ({ mutation, at })).sort((a, b) => rank(a.mutation) - rank(b.mutation) || mutationSeconds(a.mutation, budget.weights) - mutationSeconds(b.mutation, budget.weights) || a.at - b.at)
  const kept: M[] = []
  const cut: M[] = []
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

function lineOf(root: string, mutation: GateMutation): number | null {
  const target = path.join(root, mutation.file)
  if (mutation.find === null || !existsSync(target))
    return null
  const text = readFileSync(target, 'utf8')
  const at = text.indexOf(mutation.find)
  return at === -1 ? null : text.slice(0, at).split('\n').length
}

export function survivorLine(root: string, mutation: GateMutation): string {
  const line = lineOf(root, mutation)
  return `survived: ${mutation.file}:${line ?? '?'} ${mutation.operator}`
}

function unchecked(reason: string): MutationGate {
  return { lines: [`${UNCHECKED}: ${reason}`], code: 0 }
}

function ceilingMsOf<M extends GateMutation>(parts: MutationGateParts<M>): number {
  return parts.ceilingMs ?? (parts.budget === undefined ? MUTATION_CEILING_MS : parts.budget.seconds * 1000)
}

function cutLine(cut: readonly GateMutation[], budget: MutationBudget): string[] {
  return cut.length === 0 ? [] : [`${UNCHECKED}: ${cut.length} mutations on the changed files did not fit the ${Math.round(budget.seconds)} s the session gate's budget leaves after its tests; review checks them`]
}

function fitted<M extends GateMutation>(mutations: readonly M[], parts: MutationGateParts<M>): { kept: readonly M[], cut: string[] } {
  if (parts.budget === undefined)
    return { kept: mutations, cut: [] }
  const fit = fitMutations(mutations, parts.witnesses, parts.budget)
  return { kept: fit.kept, cut: cutLine(fit.cut, parts.budget) }
}

export async function mutationGate<M extends GateMutation>(parts: MutationGateParts<M>): Promise<MutationGate> {
  let built: GateMatrix<M>
  try {
    built = parts.matrix()
  }
  catch (error) {
    return unchecked(`the check catalog could not be read: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (built.full !== null)
    return unchecked(`the change reaches a full run (${built.full}), which has no layered mutations`)
  const { kept, cut } = fitted(changedMutations(built, parts.changed), parts)
  if (kept.length === 0)
    return { lines: cut, code: 0 }
  const results = await parts.run(kept, ceilingMsOf(parts))
  const survivors = results.filter(result => result.outcome === 'survived').map(result => survivorLine(parts.root, result.mutation))
  const ceiling = results.some(result => result.why === INTERRUPTED)
    ? [`${UNCHECKED}: the ${kept.length} mutations on the changed files did not fit under ${Math.round(ceilingMsOf(parts) / 1000)} s; review checks them`]
    : []
  if (survivors.length > 0)
    return { lines: [SURVIVED_HEADER, ...survivors, ...cut, ...ceiling], code: 1 }
  return { lines: [...cut, ...ceiling], code: 0 }
}

export async function mutationStep(changed: readonly string[], graph: Graph, card: { witnesses: readonly string[] } | null, parts: MutationStepParts, budget?: SizedBudget): Promise<number> {
  if (card === null || parts.mutations === undefined)
    return 0
  const gate = await parts.mutations(changed, graph, card.witnesses, remainingSeconds(budget))
  if (gate.lines.length > 0)
    parts.log(gate.lines.join('\n'))
  return gate.code
}
