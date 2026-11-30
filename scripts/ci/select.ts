import type { DatabaseSync } from 'node:sqlite'
import type { CiRuns } from '../ports/ci-reading.js'
import type { BaseText, Graph, Run } from './layers.js'
import type { TestWeights } from './shard.js'
import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { readBodyCard } from '../../src/card/grammar.js'
import { repositoryRoot } from '../core/built-entry.js'
import { cardBodyText } from '../core/card-bodies.js'
import { BUSY_TIMEOUT_MS, defaultBusPath } from '../core/db.js'
import { pnpmCommand } from '../core/owner-commands.js'
import { openDatabase } from '../core/sqlite.js'
import { GhCiRuns } from '../ports/ci-reading.js'
import { processGit } from '../ports/git.js'
import { selectRun, windowGate } from './layers.js'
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

export function cruise(): Graph {
  const run = spawnSync(process.execPath, [DEPCRUISE, '--config', '.dependency-cruiser.mjs', '--output-type', 'json', ...CRUISED], { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: CRUISE_BUFFER })
  if (run.stdout === '')
    throw new Error(`depcruise printed no result: ${run.stderr}`)
  return graphOf((JSON.parse(run.stdout) as { modules: CruiseModule[] }).modules)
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

export function windowLines(run: Run): string {
  const tests = run.kind === 'layers' ? pnpmCommand('exec', 'vitest', 'run', ...run.tests) : pnpmCommand('test')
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

export function lastGreenMain(read: Git, ci: GreenRuns): GateBase {
  const mergeBase = read(['merge-base', 'HEAD', 'origin/main']).trim()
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
export const BUDGETED_SIZES: readonly string[] = ['XS', 'S']

export function hasSessionBudget(size: string | undefined): boolean {
  return size !== undefined && BUDGETED_SIZES.includes(size)
}

export interface BudgetPlan {
  kept: string[]
  trimmed: string[]
  seconds: number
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

export function readTestWeights(root: string = REPO_ROOT): TestWeights {
  return JSON.parse(readFileSync(path.join(root, WEIGHTS_PATH), 'utf8')) as TestWeights
}

function sizeOfCardIn(db: DatabaseSync, card: number): string | undefined {
  const text = cardBodyText(db, card)
  const parsed = text === null ? null : readBodyCard(text)
  return parsed?.kind === 'card' ? parsed.card.size : undefined
}

export function cardSizeOf(card: number, busPath: string = defaultBusPath()): string | undefined {
  if (!existsSync(busPath))
    return undefined
  let db: DatabaseSync | undefined
  try {
    db = openDatabase(busPath, { readOnly: true, timeout: BUSY_TIMEOUT_MS })
    return sizeOfCardIn(db, card)
  }
  catch {
    return undefined
  }
  finally {
    db?.close()
  }
}

function windowMain(): void {
  const base = lastGreenMain(git, new GhCiRuns()).sha
  const changed = changedPathsOf(git(['diff', '--name-only', base]), git(['ls-files', '--others', '--exclude-standard']))
  console.log(windowLines(reportedRun(changed.length === 0 ? windowGate([], new Map(), () => '') : windowGate(changed, cruise(), readTest, baseTextOf(git, base)))))
}

function main(): void {
  if (process.argv.includes('--window'))
    return windowMain()
  const { rev, rest } = baseRevOf(process.argv.slice(2))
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
