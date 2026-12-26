import type { LayerMap } from '../core/layer-map.js'
import type { Programs } from '../ports/child-process.js'
import type { CiRuns } from '../ports/ci-reading.js'
import type { BaseText, Graph, LayeredRun, Run } from './layers.js'
import type { TestWeights } from './shard.js'
import { appendFileSync, readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { repositoryRoot } from '../core/built-entry.js'
import { pnpmCommand } from '../core/owner-commands.js'
import { processPrograms } from '../ports/child-process.js'
import { GhCiRuns } from '../ports/ci-reading.js'
import { baseRead, processGit, requireBase } from '../ports/git.js'
import { isSeal, narrowRun, repositoryTests, sealsIn, selectRun, windowGate } from './layers.js'
import { livenessApplies } from './sandbox-liveness.js'
import { weightOf } from './shard.js'
import { WEIGHTS_PATH } from './weights-law.js'

const REPO_ROOT = repositoryRoot(import.meta.dirname, '..', '..')
const DEPCRUISE = path.join(REPO_ROOT, 'node_modules', 'dependency-cruiser', 'bin', 'dependency-cruiser.mjs')
const CRUISED = ['scripts', 'src', 'tests']
const CRUISE_BUFFER = 256 * 1024 * 1024

interface CruiseModule { source: string, dependencies: { resolved: string }[] }

export function graphOf(modules: readonly CruiseModule[]): Graph {
  return new Map(modules.map(module => [module.source, module.dependencies.map(dependency => dependency.resolved)]))
}

export function cruise(programs: Programs = processPrograms): Graph {
  const { startError, runError, output, errors } = programs.run(process.execPath, [DEPCRUISE, '--config', '.dependency-cruiser.mjs', '--output-type', 'json', ...CRUISED], { cwd: REPO_ROOT, outputLimit: CRUISE_BUFFER })
  if (startError !== null)
    throw new Error(`depcruise did not start: ${startError.message}`)
  if (runError !== null)
    throw new Error(`depcruise did not finish: ${runError.message}`)
  if (output === '')
    throw new Error(`depcruise printed no result: ${errors}`)
  return graphOf((JSON.parse(output) as { modules: CruiseModule[] }).modules)
}

export function runSummary(run: Run): string {
  if (run.kind === 'full')
    return `Full run: ${run.why}.`
  return [
    `Layers: ${run.layers.join(', ') || 'none'} — the touched layers and every layer that depends on them.`,
    `Tests: ${run.tests.length}; every other test file is skipped because it reaches no changed module.`,
  ].join('\n')
}

export function reportedRun(run: Run): Run {
  if (run.kind === 'layers' && run.tests.length === 0)
    return { kind: 'full', why: 'the touched layers reach no test file, and vitest given no file runs every test' }
  return run
}

export function pathsOf(args: readonly string[], stdin: () => string): string[] {
  if (!args.includes('--stdin'))
    return [...args]
  return [...args.filter(arg => arg !== '--stdin'), ...stdin().split('\0').filter(entry => entry !== '')]
}

export function outputLines(run: Run): string {
  const tests = run.kind === 'layers' ? run.tests.join(' ') : ''
  return `full=${run.kind === 'full'}\ntests=${tests}\n`
}

export function changedPathsOf(diff: string, untracked: string): string[] {
  return [...new Set([...diff.split('\n'), ...untracked.split('\n')].filter(entry => entry !== ''))].sort()
}

export function windowLines(run: LayeredRun): string {
  const tests = run.tests.length === 0 ? 'no test file' : pnpmCommand('exec', 'vitest', 'run', ...run.tests)
  return `${runSummary(run)}\nWindow gate (D-194): the card's witnesses, then ${tests}, ${pnpmCommand('typecheck')} and ${pnpmCommand('lint')}, each as its own command.`
}

export type Git = (args: readonly string[]) => string

export type GreenRuns = Pick<CiRuns, 'successfulRunsOnMain'>

export interface GateBase { sha: string, why: string }

export const GREEN_RUNS_READ = 20

function inHistory(read: Git, sha: string): boolean {
  try {
    return read(['merge-base', sha, 'HEAD']).trim() === sha
  }
  catch {
    return false
  }
}

export const MAIN_BASE = 'origin/main'

export function mergeBaseWithMain(read: Git): string {
  requireBase(read, MAIN_BASE)
  return baseRead(read, `the merge-base of HEAD and ${MAIN_BASE}`, ['merge-base', 'HEAD', MAIN_BASE]).trim()
}

export function lastGreenMain(read: Git, ci: GreenRuns): GateBase {
  const mergeBase = mergeBaseWithMain(read)
  const runs = ci.successfulRunsOnMain(GREEN_RUNS_READ)
  if (runs.kind === 'failed')
    return { sha: mergeBase, why: `the merge-base with origin/main, because the last green main could not be read: ${runs.reason}` }
  const green = runs.value.find(run => inHistory(read, run.headSha))
  if (green === undefined)
    return { sha: mergeBase, why: `the merge-base with origin/main, because none of the last ${GREEN_RUNS_READ} green main runs is in this branch's history` }
  return { sha: green.headSha, why: `the last main commit with green CI, ${green.headSha.slice(0, 7)} (run ${green.databaseId})` }
}

function git(args: readonly string[]): string {
  return processGit.read(REPO_ROOT, args)
}

export function baseTextOf(read: Git, rev: string): BaseText {
  return (file) => {
    try {
      return read(['show', `${rev}:${file}`])
    }
    catch {
      return null
    }
  }
}

export const BASE_FLAG = '--base'
export const CI_BASE = 'HEAD^1'

export function baseRevOf(args: readonly string[]): { rev: string, rest: string[] } {
  const at = args.indexOf(BASE_FLAG)
  if (at === -1 || args[at + 1] === undefined)
    return { rev: CI_BASE, rest: args.filter(arg => arg !== BASE_FLAG) }
  return { rev: args[at + 1]!, rest: args.filter((_, index) => index !== at && index !== at + 1) }
}

export function readTest(test: string): string {
  return readFileSync(path.join(REPO_ROOT, test), 'utf8')
}

export const SESSION_BUDGET_SECONDS = 300
export const SIZE_BUDGET_SECONDS: Readonly<Record<string, number>> = { XS: SESSION_BUDGET_SECONDS, S: SESSION_BUDGET_SECONDS, M: 480, L: 720 }
export const UNSIZED_BUDGET_SECONDS = SIZE_BUDGET_SECONDS.L!
export const NARROW_GATE_SIZES: readonly string[] = ['XS', 'S']

export function hasNarrowGate(size: string | undefined): boolean {
  return size !== undefined && NARROW_GATE_SIZES.includes(size)
}

export function budgetOf(size: string | undefined): number {
  return (size === undefined ? undefined : SIZE_BUDGET_SECONDS[size]) ?? UNSIZED_BUDGET_SECONDS
}

export interface BudgetPlan {
  kept: string[]
  trimmed: string[]
  seconds: number
}

export interface HeldTests { count: number, seconds: number }

export interface SizedBudget {
  trimmed: readonly string[]
  seconds: number
  limit: number
  size?: string
  seals?: HeldTests
  repository?: HeldTests
}

function heldLine(what: string, held: HeldTests | undefined): string {
  return held === undefined ? '' : `; ${held.count} ${what} run beside it, ${held.seconds} s not charged to it`
}

export function budgetLine(gate: string, budget: SizedBudget): string {
  const over = budget.trimmed.length === 0 ? 'nothing is left out' : `${budget.trimmed.length} test files over it are left to CI: ${budget.trimmed.join(', ')}`
  const beside = [heldLine('seals', budget.seals), heldLine('tests that judge the whole repository', budget.repository)].join('')
  return `${gate}: the ${budget.size ?? 'unsized'} card's gate is planned at ${budget.seconds} s of its ${budget.limit} s budget by the measured test weights, the card's witnesses kept${beside}; ${over}`
}

function secondsOf(tests: readonly string[], weights: TestWeights): number {
  return tests.reduce((sum, test) => sum + weightOf(test, weights), 0)
}

function tenths(seconds: number): number {
  return Math.round(seconds * 10) / 10
}

export function budgetPlan(tests: readonly string[], always: readonly string[], preferred: readonly string[], weights: TestWeights, budget: number = SESSION_BUDGET_SECONDS): BudgetPlan {
  const kept = tests.filter(test => always.includes(test))
  let seconds = secondsOf(kept, weights)
  const rank = (test: string): number => preferred.includes(test) ? 0 : 1
  const rest = tests.filter(test => !always.includes(test)).sort((a, b) => rank(a) - rank(b) || weightOf(a, weights) - weightOf(b, weights) || (a < b ? -1 : a > b ? 1 : 0))
  const trimmed: string[] = []
  for (const test of rest) {
    const weight = weightOf(test, weights)
    if (seconds + weight > budget) {
      trimmed.push(test)
      continue
    }
    kept.push(test)
    seconds += weight
  }
  return { kept: kept.sort(), trimmed: trimmed.sort(), seconds: tenths(seconds) }
}

export interface SealedPlan { tests: string[], budget: SizedBudget }

function heldOf(tests: readonly string[], weights: TestWeights): HeldTests | undefined {
  return tests.length === 0 ? undefined : { count: tests.length, seconds: tenths(secondsOf(tests, weights)) }
}

export function planBesideSeals(tests: readonly string[], graph: Graph, card: WindowCard, preferred: readonly string[], weights: TestWeights, repository: readonly string[] = []): SealedPlan {
  const sealed = heldOf(sealsIn(graph), weights)
  const judging = heldOf(repository, weights)
  const held = new Set([...sealsIn(graph), ...repository])
  const limit = budgetOf(card.size)
  const plan = budgetPlan(tests.filter(test => !isSeal(test) && !held.has(test)), card.witnesses, preferred, weights, limit)
  const budget: SizedBudget = {
    trimmed: plan.trimmed,
    seconds: plan.seconds,
    limit,
    ...(card.size === undefined ? {} : { size: card.size }),
    ...(sealed === undefined ? {} : { seals: sealed }),
    ...(judging === undefined ? {} : { repository: judging }),
  }
  return { tests: [...plan.kept, ...held].sort(), budget }
}

export function readTestWeights(root: string = REPO_ROOT): TestWeights {
  return JSON.parse(readFileSync(path.join(root, WEIGHTS_PATH), 'utf8')) as TestWeights
}

interface WindowChange { changed: string[], graph: Graph, run: Run }

function windowChange(read: Git, ci: GreenRuns, graph: () => Graph, testText: (test: string) => string): WindowChange {
  const base = lastGreenMain(read, ci).sha
  const changed = changedPathsOf(read(['diff', '--name-only', base]), read(['ls-files', '--others', '--exclude-standard']))
  if (changed.length === 0)
    return { changed, graph: new Map(), run: windowGate([], new Map(), () => '') }
  const cruised = graph()
  return { changed, graph: cruised, run: windowGate(changed, cruised, testText, baseTextOf(read, base)) }
}

export interface WindowCard { size?: string, witnesses: readonly string[] }

export const UNREAD_WINDOW_CARD: WindowCard = { witnesses: [] }

export const SIZE_FLAG = '--size'
export const WITNESS_FLAG = '--witness'

function valuesAfter(args: readonly string[], flag: string): string[] {
  return args.flatMap((arg, at) => arg === flag && args[at + 1] !== undefined ? [args[at + 1]!] : [])
}

export function windowCardOf(args: readonly string[]): WindowCard {
  const size = valuesAfter(args, SIZE_FLAG).at(-1)
  const witnesses = valuesAfter(args, WITNESS_FLAG)
  if (size === undefined)
    return { witnesses }
  if (SIZE_BUDGET_SECONDS[size] === undefined)
    throw new Error(`${SIZE_FLAG} ${size} is not a card size; the sizes are ${Object.keys(SIZE_BUDGET_SECONDS).join(', ')}`)
  return { size, witnesses }
}

export interface WindowPlan { run: LayeredRun, budget: SizedBudget }

export function windowPlan(run: Run, changed: readonly string[], graph: Graph, card: WindowCard, weights: TestWeights, map?: LayerMap, repository: readonly string[] = []): WindowPlan {
  const near = narrowRun(changed, graph, map)
  const reached = run.kind === 'layers' ? run : near
  const witnesses = card.witnesses.filter(test => graph.has(test))
  const { tests, budget } = planBesideSeals([...new Set([...reached.tests, ...witnesses])], graph, { ...card, witnesses }, near.tests, weights, repository)
  return { run: { kind: 'layers', layers: reached.layers, tests }, budget }
}

export function windowGatePlan(read: Git, ci: GreenRuns, graph: () => Graph, testText: (test: string) => string, card: WindowCard, weights: TestWeights): WindowPlan {
  const change = windowChange(read, ci, graph, testText)
  return windowPlan(change.run, change.changed, change.graph, card, weights, undefined, repositoryTests(change.graph, testText))
}

function windowMain(): void {
  const plan = windowGatePlan(git, new GhCiRuns(), cruise, readTest, windowCardOf(process.argv.slice(2)), readTestWeights())
  console.log(`${windowLines(plan.run)}\n${budgetLine('window', plan.budget)}`)
}

function main(): void {
  if (process.argv.includes('--window'))
    return windowMain()
  const { rev, rest } = baseRevOf(process.argv.slice(2))
  requireBase(git, rev)
  const changed = pathsOf(rest, () => readFileSync(0, 'utf8'))
  const run = reportedRun(changed.length === 0 ? selectRun([], new Map(), () => '') : selectRun(changed, cruise(), readTest, undefined, baseTextOf(git, rev)))
  console.log(runSummary(run))
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, `${outputLines(run)}liveness=${livenessApplies(changed)}\n`)
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${runSummary(run)}\n`)
}

if (process.argv[1] === import.meta.filename)
  main()
