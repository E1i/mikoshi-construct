import type { Graph } from '../ci/layers.js'
import type { CheckCatalogReader, CheckCatalogRepository, CheckCatalogs, RecordedMutation } from '../core/quality/check-catalog-tables.js'
import type { Programs } from '../ports/child-process.js'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { parseArgs } from 'node:util'
import { selectRun } from '../ci/layers.js'
import { cruise } from '../ci/select.js'
import { CHECKS_MATRIX_EVENT } from '../core/events/events.js'
import { repositoryRoot } from '../core/layout/built-entry.js'
import { defaultBusPath } from '../core/layout/bus-path.js'
import { processPrograms } from '../ports/child-process.js'
import { isFullSha, prOf } from '../ports/identifier-shapes.js'
import { killedAgainLine, launchLine, repairedRun } from '../ports/tree-publish.js'
import { MATRIX_CHECK, startBoundCheck } from './check-catalog.js'

const REPO_ROOT = repositoryRoot(import.meta.dirname, '..', '..')
const HELD_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const
export const CHECKS_MATRIX_ACTOR_PREFIX = 'worker:checks-matrix:'

export type MatrixMutation = RecordedMutation

export type SkipReason = 'no test predicted to kill it' | 'not a find and replace line' | 'its layer is not touched' | 'the catalog predates its find and replace columns; refill it'

export interface MatrixLayer { layer: string, tests: string[], mutations: MatrixMutation[] }

export interface Matrix {
  full: string | null
  layers: MatrixLayer[]
  skipped: { mutation: MatrixMutation, why: SkipReason }[]
}

export type MutationOutcome = 'killed' | 'survived' | 'not-run'

export type NotRunReason
  = | 'it is not a find and replace line with a predicted test'
    | 'its file or its test is outside the tree'
    | 'its test file does not exist'
    | 'the find text does not occur exactly once'
    | 'its test is red on the unmutated file'
    | 'its test did not run'
    | 'the run was interrupted'

export interface MatrixResult { mutation: MatrixMutation, outcome: MutationOutcome, why: NotRunReason | null }

export type TestRun = 'passed' | 'failed' | 'error' | 'interrupted'

export type RunTest = (root: string, test: string, signal: AbortSignal) => TestRun | Promise<TestRun>

function skipReason(mutation: MatrixMutation, layers: readonly string[], findRecorded: boolean): SkipReason | null {
  if (!layers.includes(mutation.layer))
    return 'its layer is not touched'
  if (mutation.killedBy === null)
    return 'no test predicted to kill it'
  if (!findRecorded)
    return 'the catalog predates its find and replace columns; refill it'
  return mutation.find === null ? 'not a find and replace line' : null
}

export function buildMatrix(changed: readonly string[], graph: Graph, testText: (test: string) => string, catalog: Pick<CheckCatalogRepository, 'layersByTest' | 'missingMutationColumns' | 'mutations'>): Matrix {
  const run = selectRun(changed, graph, testText)
  if (run.kind === 'full')
    return { full: run.why, layers: [], skipped: [] }
  const catalogTests = [...catalog.layersByTest()]
  const missing = catalog.missingMutationColumns()
  const mutations = catalog.mutations()
  const skipped = mutations.flatMap((mutation) => {
    const why = skipReason(mutation, run.layers, missing.length === 0)
    return why === null ? [] : [{ mutation, why }]
  })
  const kept = mutations.filter(mutation => !skipped.some(entry => entry.mutation === mutation))
  const layers = run.layers.map(layer => ({
    layer,
    tests: catalogTests.filter(([test, own]) => own.includes(layer) && run.tests.includes(test)).map(([test]) => test).sort(),
    mutations: kept.filter(mutation => mutation.layer === layer),
  }))
  return { full: null, layers, skipped }
}

export function busMatrix(changed: readonly string[], graph: Graph, testText: (test: string) => string, catalogs: CheckCatalogReader, busPath: string = defaultBusPath()): Matrix {
  const matrix = catalogs.read<Matrix | null>(busPath, null, catalog => buildMatrix(changed, graph, testText, catalog))
  if (matrix === null)
    throw new Error(`no bus at ${busPath}`)
  return matrix
}

export async function vitestRun(root: string, test: string, signal: AbortSignal, programs: Programs = processPrograms): Promise<TestRun> {
  const args = ['--dir', root, 'exec', 'vitest', 'run', test]
  const { end, killedAgain } = await repairedRun(launchLine(['pnpm', ...args]), root, async () => {
    const { exitCode, signal: killedBy, startError } = await programs.start('pnpm', args, { output: 'dropped', errors: 'dropped', stopOn: signal }).ended
    return { status: exitCode, signal: killedBy, started: startError === null }
  }, () => signal.aborted)
  if (signal.aborted || end.signal !== null)
    return 'interrupted'
  if (killedAgain !== null)
    console.error(killedAgainLine(killedAgain).trim())
  if (!end.started || killedAgain !== null)
    return 'error'
  return end.status === 0 ? 'passed' : 'failed'
}

export class MutationGuard {
  #pending: { target: string, original: string } | null = null
  readonly #abort = new AbortController()

  get signal(): AbortSignal {
    return this.#abort.signal
  }

  apply(target: string, original: string, mutated: string): void {
    this.#pending = { target, original }
    writeFileSync(target, mutated)
  }

  restore(): void {
    if (this.#pending !== null)
      writeFileSync(this.#pending.target, this.#pending.original)
    this.#pending = null
  }

  abandon(): void {
    this.#abort.abort()
    this.restore()
  }
}

function insideTree(root: string, file: string): string | null {
  const target = path.resolve(root, file)
  const relative = path.relative(root, target)
  return relative === '' || relative.startsWith('..') || path.isAbsolute(relative) ? null : target
}

function notRun(mutation: MatrixMutation, why: NotRunReason): MatrixResult {
  return { mutation, outcome: 'not-run', why }
}

function resultOf(mutation: MatrixMutation, mutated: TestRun): MatrixResult {
  if (mutated === 'interrupted')
    return notRun(mutation, 'the run was interrupted')
  if (mutated === 'error')
    return notRun(mutation, 'its test did not run')
  return { mutation, outcome: mutated === 'failed' ? 'killed' : 'survived', why: null }
}

export function holdSignalsUntilRestored(guard: MutationGuard): void {
  for (const signal of HELD_SIGNALS) {
    process.once(signal, () => {
      guard.abandon()
      process.exit(128 + os.constants.signals[signal])
    })
  }
}

export async function runMutation(root: string, mutation: MatrixMutation, runTest: RunTest = vitestRun, guard = new MutationGuard()): Promise<MatrixResult> {
  const { find, replacement, killedBy } = mutation
  if (find === null || replacement === null || killedBy === null)
    return notRun(mutation, 'it is not a find and replace line with a predicted test')
  const target = insideTree(root, mutation.file)
  const test = insideTree(root, killedBy)
  if (target === null || test === null)
    return notRun(mutation, 'its file or its test is outside the tree')
  if (!existsSync(test))
    return notRun(mutation, 'its test file does not exist')
  const original = readFileSync(target, 'utf8')
  if (original.split(find).length !== 2)
    return notRun(mutation, 'the find text does not occur exactly once')
  const base = await runTest(root, killedBy, guard.signal)
  if (base === 'interrupted')
    return notRun(mutation, 'the run was interrupted')
  if (base !== 'passed')
    return notRun(mutation, base === 'failed' ? 'its test is red on the unmutated file' : 'its test did not run')
  guard.apply(target, original, original.replace(find, () => replacement))
  try {
    return resultOf(mutation, await runTest(root, killedBy, guard.signal))
  }
  finally {
    guard.restore()
  }
}

export async function runMatrix(matrix: Matrix, root: string, runTest: RunTest = vitestRun, guard = new MutationGuard()): Promise<MatrixResult[]> {
  const results: MatrixResult[] = []
  for (const mutation of matrix.layers.flatMap(layer => layer.mutations)) {
    const interrupted = results.some(result => result.why === 'the run was interrupted')
    results.push(interrupted ? notRun(mutation, 'the run was interrupted') : await runMutation(root, mutation, runTest, guard))
  }
  return results
}

export function matrixSummary(matrix: Matrix, results: readonly MatrixResult[]): string {
  if (matrix.full !== null)
    return `Matrix: not built, full run: ${matrix.full}.`
  const lines = matrix.layers.map((layer) => {
    const outcomes = layer.mutations.map((mutation) => {
      const result = results.find(entry => entry.mutation === mutation)
      const why = result?.why ?? null
      return `${result?.outcome ?? 'not-run'} #${mutation.card}/${mutation.id}${why === null ? '' : ` (${why})`}`
    })
    return `Layer ${layer.layer}: ${layer.tests.length} tests; mutations: ${outcomes.join(', ') || 'none'}.`
  })
  const skipped = matrix.skipped.map(entry => `Skipped #${entry.mutation.card}/${entry.mutation.id}: ${entry.why}.`)
  return [...lines, ...skipped].join('\n')
}

export interface MatrixTarget { pr: number, head: string | null }

export interface MatrixArguments { changed: string[], target: MatrixTarget | null }

export function matrixArguments(args: readonly string[]): MatrixArguments {
  const { values, positionals } = parseArgs({ args: [...args], options: { pr: { type: 'string' }, head: { type: 'string' } }, allowPositionals: true })
  if (values.pr === undefined) {
    if (values.head !== undefined)
      throw new Error('--head needs --pr')
    return { changed: positionals, target: null }
  }
  const pr = prOf(Number(values.pr))
  if (pr === null)
    throw new Error(`--pr is not a positive integer: ${values.pr}`)
  if (values.head !== undefined && !isFullSha(values.head))
    throw new Error(`--head is not a full sha: ${values.head}`)
  return { changed: positionals, target: { pr, head: values.head ?? null } }
}

export function matrixCounts(results: readonly MatrixResult[]): Record<MutationOutcome, number> {
  const count = (outcome: MutationOutcome) => results.filter(result => result.outcome === outcome).length
  return { 'killed': count('killed'), 'survived': count('survived'), 'not-run': count('not-run') }
}

export function appendMatrix(catalog: Pick<CheckCatalogRepository, 'append'>, target: MatrixTarget, matrix: Matrix, results: readonly MatrixResult[], ts: string, session = String(process.pid)): boolean {
  const counts = matrixCounts(results)
  return catalog.append({
    ts,
    type: CHECKS_MATRIX_EVENT,
    actor: `${CHECKS_MATRIX_ACTOR_PREFIX}${session}`,
    cardId: null,
    pr: target.pr,
    head: target.head,
    dedupeKey: `${CHECKS_MATRIX_EVENT}:${target.pr}:${target.head ?? ts}`,
    payload: { full: matrix.full, killed: counts.killed, survived: counts.survived, notRun: counts['not-run'], skipped: matrix.skipped.length, summary: matrixSummary(matrix, results) },
    legacy: false,
  })
}

export async function checkMatrix(args: readonly string[], catalogs: CheckCatalogs): Promise<void> {
  const { changed, target } = matrixArguments(args)
  const matrix = busMatrix(changed, cruise(), test => readFileSync(path.join(REPO_ROOT, test), 'utf8'), catalogs)
  const guard = new MutationGuard()
  holdSignalsUntilRestored(guard)
  const results = await runMatrix(matrix, REPO_ROOT, vitestRun, guard)
  const summary = matrixSummary(matrix, results)
  console.log(summary)
  if (target !== null)
    catalogs.write(defaultBusPath(), catalog => appendMatrix(catalog, target, matrix, results, new Date().toISOString()))
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`)
}

if (process.argv[1] === import.meta.filename)
  void startBoundCheck(MATRIX_CHECK, process.argv.slice(2))
