import type { CheckCatalogReader, CheckCatalogs } from '../core/quality/check-catalog-tables.js'
import type { LayerMap } from '../core/quality/layer-map.js'
import type { ProgramResult, Programs } from '../ports/child-process.js'
import type { BranchCardRuns, BranchTests, CardLayers } from './card-runs.js'
import type { GateMode, GateRun } from './gate-runs.js'
import type { BaseText, Graph, Judges, LayeredRun, Run } from './layers.js'
import type { Capability, OutsideReading, SandboxFailing } from './sandbox-failing.js'
import type { Stale } from './sandbox-liveness.js'
import type { GateBase, Git, GreenRuns, SizedBudget } from './select.js'
import type { TestWeights } from './shard.js'
import type { VitestRun } from './test-command.js'
import type { TestOutcome } from './vitest-report.js'
import { existsSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { testFoldersOfLayers } from '../cli/check-catalog.js'
import { pnpmCommand } from '../core/command-registry/owner-commands.js'
import { GATE_RUN } from '../core/events/events.js'
import { PACKAGE_SCRIPT_LAUNCHER } from '../core/layout/built-entry.js'
import { defaultBusPath } from '../core/layout/bus-path.js'
import { readLayerMap } from '../core/quality/layer-map.js'
import { machineSessions } from '../core/quality/machine-sessions.js'
import { withinTouches } from '../policy/touch-scope.js'
import { processPrograms } from '../ports/child-process.js'
import { GhCiRuns } from '../ports/ci-reading.js'
import { processGit } from '../ports/git.js'
import { appendBusEvent, branchCardRuns, NoBusFile } from './card-runs.js'
import { dropSpool, GATE_RUN_SPOOL, gateRunEvent, greenGateOn, greenOnTree, modeOfArgs, sourceOf, spooledGateRuns, spoolGateRun, touchesModuleFiles, verdictOfCode, workingTreeHash } from './gate-runs.js'
import { importingTests, isSeal, isTest, NARROW_WHY, narrowRun, NO_BASE, NO_JUDGES, registryTier, repositoryTests, reverseGraph, sealsIn, sessionRun, touchesShared, withJudgesMet } from './layers.js'
import { CAPABILITIES, normLine, outsideLine, outsideTheChange, probeCapabilities, SANDBOX_FAILING, sandboxNorm } from './sandbox-failing.js'
import { listedFiles, livenessApplies, runTraced, staleInSandbox, staleLines } from './sandbox-liveness.js'
import { baseTextOf, budgetLine, ciJudgesIn, cruise, hasNarrowGate, lastGreenMain, planWithSeals, readTest, readTestWeights, runSummary } from './select.js'
import { PASS_WITH_NO_TESTS, REPO_ROOT, RETRY, runVitest } from './test-command.js'
import { outcomesOf, testKey } from './vitest-report.js'

export const CI_DIFF = ['diff', '--name-only', '--no-renames', '-z']
export const PREPUSH_COMMAND = pnpmCommand('exec', ...PACKAGE_SCRIPT_LAUNCHER.split(' '), 'scripts/ci/prepush-entry.ts')
export const ROUND_FLAG = '--round'
export const LINT_COMMAND = pnpmCommand('lint')
const ESLINT_BIN = path.join(REPO_ROOT, 'node_modules', 'eslint', 'bin', 'eslint.js')
const LINT_FOUND_PROBLEMS = 1
export const CONTRACT_BUMP_ARGS: readonly string[] = ['--silent', 'contract:bump', '--recorded-base']
const CONTRACT_BUMP_UNCHECKED = 3

export type Verdict
  = | { kind: 'green', ran: number }
    | { kind: 'red', failed: string[], outcomes?: readonly TestOutcome[] }
    | { kind: 'broken', why: string }

export interface Gate { lines: string[], code: number }

const RAN = new Set(['passed', 'failed'])

export function withCardRuns(run: LayeredRun, reading: CardLayers | null, graph: Graph): LayeredRun {
  if (reading === null)
    return run
  const added = [...graph.keys()].filter(test => isTest(test) && withinTouches(test, reading.tests))
  return { kind: 'layers', layers: [...new Set([...run.layers, ...reading.layers])].sort(), tests: [...new Set([...run.tests, ...added])].sort() }
}

export function testsOfBranch(graph: Graph, folders: BranchTests['folders']): BranchTests {
  return { tests: [...graph.keys()].filter(isTest), folders }
}

export type BranchCard = Extract<BranchCardRuns, { kind: 'card' }> & { size?: string }

export function cardSizeOf(card: number, catalogs: CheckCatalogReader, busPath: string = defaultBusPath()): string | undefined {
  try {
    return catalogs.read(busPath, undefined, catalog => catalog.sizeOfCard(card))
  }
  catch {
    return undefined
  }
}

export function cardOfBranch(read: Git, graph: Graph, catalogs: CheckCatalogReader, busPath: string = defaultBusPath()): BranchCard | null {
  const found = branchCardRuns(read(['rev-parse', '--abbrev-ref', 'HEAD']).trim(), catalogs, busPath, testsOfBranch(graph, testFoldersOfLayers(readLayerMap())))
  if (found.kind === 'unreadable')
    console.log(`prepush: the card of the branch could not be read, the selection stays the changed paths': ${found.why}`)
  return found.kind === 'card' ? { ...found, size: cardSizeOf(found.card, catalogs, busPath) } : null
}

export function ciArgs(run: Run): string[] {
  return run.kind === 'layers' ? [...run.tests, PASS_WITH_NO_TESTS, RETRY] : [RETRY]
}

export function leftOut(run: Run, list: readonly SandboxFailing[]): SandboxFailing[] {
  return list.filter(entry => !isSeal(entry.file) && (entry.test !== '' || run.kind === 'full' || run.tests.includes(entry.file)))
}

function literal(name: string): string {
  return name.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function sessionArgs(run: Run, list: readonly SandboxFailing[]): string[] {
  const out = leftOut(run, list)
  const files = out.filter(entry => entry.test === '').flatMap(entry => ['--exclude', entry.file])
  const pattern = withoutTests(out)
  return [...ciArgs(run), ...files, ...(pattern === null ? [] : ['-t', pattern])]
}

function withoutTests(list: readonly SandboxFailing[]): string | null {
  const names = [...new Set(list.filter(entry => entry.test !== '').map(entry => literal(entry.test)))]
  return names.length === 0 ? null : `^(?!(?:${names.join('|')})$)`
}

export function testsVerdict(run: VitestRun, root = REPO_ROOT): Verdict {
  if (run.error !== null)
    return { kind: 'broken', why: `the test command did not start: ${run.error}` }
  if (run.report === null)
    return { kind: 'broken', why: `the test command exited ${run.status} and wrote no report` }
  const outcomes = outcomesOf(run.report, root)
  const failed = outcomes.filter(outcome => outcome.state === 'failed').map(outcome => testKey(outcome.file, outcome.name))
  if (failed.length > 0)
    return { kind: 'red', failed, outcomes }
  if (run.status !== 0)
    return { kind: 'broken', why: `the test command exited ${run.status} with no failed test in its report` }
  return { kind: 'green', ran: outcomes.filter(outcome => RAN.has(outcome.state)).length }
}

function brokenGate(why: string): Gate {
  return {
    lines: [
      'prepush: broken — the push does not happen.',
      `finding: the pre-push test command is broken: ${why}`,
      'The pre-push test command cannot run in the card session: ask about it in a question record of kind agent-question; whether the command or the session is repaired is decided there, and the card does not repair product code to get past it.',
    ],
    code: 2,
  }
}

export interface SessionSkips {
  sandbox: readonly string[]
  slow: readonly string[]
  refused?: readonly SandboxFailing[]
  budget?: SizedBudget
}

export interface Selection {
  changed: readonly string[]
  run: LayeredRun
  why: string
  skipped?: SessionSkips
}

export function sessionSelection(changed: readonly string[], graph: Graph, testText: (test: string) => string, reading: CardLayers | null, map?: LayerMap, base: BaseText = NO_BASE): Selection {
  const session = sessionRun(changed, graph, testText, map, base)
  return { changed, run: withCardRuns(session.run, reading, graph), why: session.why }
}

function withWitnesses(selection: Selection, witnesses: readonly string[], graph: Graph): Selection {
  const present = [...selection.run.tests, ...witnesses].filter(test => graph.has(test))
  return { ...selection, run: { ...selection.run, tests: [...new Set(present)].sort() } }
}

export const SESSION_SLOW_TESTS: readonly string[] = [
  'scripts/tests/bus/launch-node.test.ts',
  'scripts/tests/bus/launch-queue.test.ts',
  'scripts/tests/bus/restart-first-tick.test.ts',
  'scripts/tests/ci/layer-has-tests.test.ts',
]

export const CENTRAL_REACH = 10

export interface SessionLists {
  failing: readonly SandboxFailing[]
  slow: readonly string[]
  weights?: () => TestWeights
}

export const SESSION_LISTS: SessionLists = { failing: SANDBOX_FAILING, slow: SESSION_SLOW_TESTS, weights: () => readTestWeights() }

export type SessionCard = Pick<BranchCard, 'reading' | 'witnesses'> & Partial<Pick<BranchCard, 'touches' | 'size'>>

function isSessionSlow(test: string, slow: readonly string[]): boolean {
  return slow.some(entry => entry.endsWith('/') ? test.startsWith(entry) : test === entry)
}

export function centralFiles(changed: readonly string[], graph: Graph): Set<string> {
  const reverse = reverseGraph(graph)
  return new Set(changed.filter(file => (reverse.get(file) ?? []).filter(isTest).length > CENTRAL_REACH))
}

export function sandboxSkipped(run: LayeredRun, failing: readonly SandboxFailing[], repository: readonly string[] = []): string[] {
  const listed = new Set(failing.filter(entry => entry.test === '' || !repository.includes(entry.file)).map(entry => entry.file))
  return run.tests.filter(test => listed.has(test) && !isSeal(test))
}

export function slowThroughACentralFile(run: LayeredRun, changed: readonly string[], graph: Graph, named: ReadonlySet<string>, slow: readonly string[], repository: readonly string[] = []): string[] {
  const central = centralFiles(changed, graph)
  const subjects = new Set(changed.filter(file => !central.has(file)))
  return run.tests.filter(test => isSessionSlow(test, slow) && !isSeal(test) && !repository.includes(test) && !named.has(test) && !(graph.get(test) ?? []).some(file => subjects.has(file)))
}

function judgesSelected(selection: Selection, judges: Judges): string[] {
  return selection.run.tests.filter(test => judges.has(test))
}

export function sessionSkips(selection: Selection, graph: Graph, card: SessionCard, lists: SessionLists = SESSION_LISTS, judges: Judges = NO_JUDGES): Selection {
  const repository = judgesSelected(selection, judges)
  const named = new Set([...selection.changed, ...card.witnesses, ...(card.touches ?? []), ...card.reading.paths, ...card.reading.tests])
  const sandbox = sandboxSkipped(selection.run, lists.failing, repository)
  const slow = slowThroughACentralFile(selection.run, selection.changed, graph, named, lists.slow, repository).filter(test => !sandbox.includes(test))
  const dropped = new Set([...sandbox, ...slow])
  const refused = refusedOf(repository, lists.failing)
  return { ...selection, run: { ...selection.run, tests: selection.run.tests.filter(test => !dropped.has(test)) }, skipped: { sandbox, slow, ...(refused.length === 0 ? {} : { refused }) } }
}

function refusedOf(repository: readonly string[], failing: readonly SandboxFailing[]): SandboxFailing[] {
  return failing.filter(entry => repository.includes(entry.file))
}

function refusedLine({ file, test, refused }: SandboxFailing): string {
  return `prepush: left to CI, the sandbox refuses a test that judges the whole repository: ${test === '' ? file : testKey(file, test)} — ${refused}`
}

export function skippedLines(skipped: SessionSkips | undefined): string[] {
  if (skipped === undefined)
    return []
  return [
    ...(skipped.sandbox.length === 0 ? [] : [`prepush: skipped in this card session, ${skipped.sandbox.length} test files scripts/ci/sandbox-failing.jsonl lists; CI and the witness node run them: ${skipped.sandbox.join(', ')}`]),
    ...(skipped.slow.length === 0 ? [] : [`prepush: skipped in this card session, ${skipped.slow.length} slow test files reached only through a central file; CI runs them: ${skipped.slow.join(', ')}`]),
    ...(skipped.refused ?? []).map(refusedLine),
    ...(skipped.budget === undefined ? [] : [budgetLine('prepush', skipped.budget)]),
  ]
}

export const GATE_ENV = 'MIKOSHI_GATE'
export const GATE_WIDTHS = ['narrow', 'tier', 'closure'] as const
export type GateWidth = typeof GATE_WIDTHS[number]
const DEFAULT_WIDTH: GateWidth = 'tier'
export const NARROW_ONLY_WHY = `the card's own tests only, as ${GATE_ENV}=narrow; typecheck and lint run beside them`

export function gateWidthOf(env: Readonly<Record<string, string | undefined>> = process.env): GateWidth {
  const value = env[GATE_ENV]
  if (value === undefined || value === '')
    return DEFAULT_WIDTH
  const width = GATE_WIDTHS.find(known => known === value)
  if (width === undefined)
    throw new Error(`${GATE_ENV}=${value} is none of ${GATE_WIDTHS.join(', ')}; set one of them or unset it for ${DEFAULT_WIDTH}`)
  return width
}

export function cardSelection(changed: readonly string[], graph: Graph, card: SessionCard, testText: (test: string) => string, map?: LayerMap, base: BaseText = NO_BASE, width: GateWidth = gateWidthOf(), judges: Judges = repositoryTests(graph, testText)): Selection {
  const near = narrowRun(changed, graph, map)
  const always = [...sealsIn(graph), ...ciJudgesIn(graph, card.size), ...card.witnesses]
  const judged = (selection: Selection, importers: readonly string[]): Selection => withWitnesses({ ...selection, run: withJudgesMet(selection.run, judges, changed, graph, importers) }, always, graph)
  if (width === 'narrow')
    return judged({ changed, run: near, why: NARROW_ONLY_WHY }, near.tests)
  const isWide = width === 'closure' || (touchesShared(changed) && !hasNarrowGate(card.size))
  const reached = isWide
    ? sessionSelection(changed, graph, testText, card.reading, map, base)
    : { changed, run: withCardRuns(near, card.reading, graph), why: NARROW_WHY }
  return judged(withWitnesses(reached, registryTier(graph, testText), graph), isWide ? importingTests(changed, graph) : near.tests)
}

export function gateSelection(changed: readonly string[], graph: Graph, card: SessionCard | null, testText: (test: string) => string = readTest, map?: LayerMap, lists: SessionLists = SESSION_LISTS, base: BaseText = NO_BASE, width: GateWidth = gateWidthOf()): Selection {
  const judges = repositoryTests(graph, testText)
  if (card === null)
    return selectionWithoutACard(sessionSelection(changed, graph, testText, null, map, base), judges, graph, lists.failing)
  const skipped = sessionSkips(cardSelection(changed, graph, card, testText, map, base, width, judges), graph, card, lists, judges)
  return width === 'closure' ? skipped : withinBudget(skipped, graph, card, lists.weights?.() ?? {}, map, judges)
}

function selectionWithoutACard(selection: Selection, judges: Judges, graph: Graph, failing: readonly SandboxFailing[]): Selection {
  const { changed, run } = selection
  const judged = withWitnesses({ ...selection, run: withJudgesMet(run, judges, changed, graph, importingTests(changed, graph)) }, [...sealsIn(graph), ...ciJudgesIn(graph, undefined)], graph)
  const refused = refusedOf(judgesSelected(judged, judges), failing)
  return refused.length === 0 ? judged : { ...judged, skipped: { sandbox: [], slow: [], refused } }
}

export function withinBudget(selection: Selection, graph: Graph, card: SessionCard, weights: TestWeights, map?: LayerMap, judges: Judges = NO_JUDGES): Selection {
  const { tests, budget } = planWithSeals(selection.run.tests, graph, card, narrowRun(selection.changed, graph, map).tests, weights, judges)
  const skipped = selection.skipped ?? { sandbox: [], slow: [] }
  return { ...selection, run: { ...selection.run, tests }, skipped: { ...skipped, budget } }
}

export const NO_TESTS: Verdict = { kind: 'green', ran: 0 }

export function roundTests(run: Run, vitest: () => VitestRun): Verdict {
  return run.kind === 'layers' && run.tests.length === 0 ? NO_TESTS : testsVerdict(vitest())
}

export const FULL_RUN_IS_CI = 'the full suite is CI\'s, and the merge waits for its green run'

export function greenLine(ran: number): string {
  return `prepush: green — ${ran} tests of the session selection ran; ${FULL_RUN_IS_CI}; the push may go.`
}

export const SANDBOX_NORM_LINE = `prepush: green apart from sandbox norm; ${FULL_RUN_IS_CI}; the push may go.`

export const OUTSIDE_LINE = `prepush: green apart from reds outside the change, which CI judges; ${FULL_RUN_IS_CI}; the push may go.`

const EVERY_CAPABILITY: ReadonlySet<Capability> = new Set(CAPABILITIES)

export interface Suite {
  vitest: (args: readonly string[]) => VitestRun
  liveness: () => Stale[] | null
  queue: Queue
  log: (line: string) => void
  capabilities?: () => Promise<ReadonlySet<Capability>>
  overloaded?: () => boolean
  record?: (ran: GateOutcome) => void
}

export type GateOutcome = Pick<GateRun, 'mode' | 'reason' | 'seconds' | 'tests' | 'verdict'>

export type CardScope = Pick<BranchCard, 'touches' | 'witnesses' | 'witnessesUnread'>

export interface CardOnMachine extends CardScope { overloaded: boolean }

export async function testStep(selection: Selection, suite: Suite, card: CardScope | null = null): Promise<number> {
  const { changed, run, why } = selection
  suite.log(`prepush: the gate runs ${why}; ${FULL_RUN_IS_CI}.`)
  suite.log(runSummary(run))
  skippedLines(selection.skipped).forEach(line => suite.log(line))
  return throughQueue(run, async () => {
    const started = Date.now()
    let ran: string[] | null = null
    const verdict = roundTests(run, () => suite.vitest(ran = sessionArgs(run, SANDBOX_FAILING)))
    const onMachine = card === null ? null : { touches: card.touches, witnesses: card.witnesses, witnessesUnread: card.witnessesUnread, overloaded: verdict.kind === 'red' && (suite.overloaded?.() ?? false) }
    const available = verdict.kind === 'red' ? await (suite.capabilities ?? probeCapabilities)() : EVERY_CAPABILITY
    const gate = prepushGate(changed, () => verdict, suite.liveness, available, onMachine)
    const seconds = Math.round((Date.now() - started) / 1000)
    suite.log([...gate.lines, `prepush: ${seconds} s of local tests`].join('\n'))
    const mode: GateMode = modeOfArgs(ran)
    suite.record?.({ mode, reason: why, seconds, tests: run.tests.length })
    return gate.code
  }, suite.queue)
}

function outsideOfCard(changed: readonly string[], failed: readonly string[], outcomes: readonly TestOutcome[], card: CardOnMachine | null): OutsideReading {
  if (card === null || card.witnessesUnread === true)
    return { outside: [], real: [...failed] }
  const { touches, witnesses, overloaded } = card
  return outsideTheChange(failed, outcomes, { witnesses, overloaded, reaches: file => changed.includes(file) || withinTouches(file, touches) })
}

export function prepushGate(changed: readonly string[], tests: () => Verdict, liveness: () => Stale[] | null, available: ReadonlySet<Capability> = EVERY_CAPABILITY, card: CardOnMachine | null = null): Gate {
  const verdict = tests()
  if (verdict.kind === 'broken')
    return brokenGate(verdict.why)
  const reading = verdict.kind === 'red' ? sandboxNorm(verdict.failed, available) : null
  const { outside, real } = outsideOfCard(changed, reading?.real ?? [], verdict.kind === 'red' ? verdict.outcomes ?? [] : [], card)
  const outsideLines = outside.map(outsideLine)
  if (reading !== null && real.length > 0)
    return { lines: ['prepush: red — the push does not happen; fix these in this session and run the gate again:', ...real.map(key => `failed: ${key}`), ...reading.norm.map(normLine), ...outsideLines], code: 1 }
  const normLines = reading === null || reading.norm.length === 0 ? [] : ['prepush: these reds are sandbox norm — each test declares a capability this sandbox lacks, so it is red on main here too; another run changes nothing, and CI runs them:', ...reading.norm.map(normLine)]
  if (livenessApplies(changed)) {
    const stale = liveness()
    if (stale === null)
      return brokenGate('the sandbox liveness run wrote no report')
    if (stale.length > 0)
      return { lines: ['prepush: red — this change touches the sandbox list or the selector, and the liveness check is red; the push does not happen:', ...staleLines(stale)], code: 1 }
  }
  if (outside.length > 0)
    return { lines: [...normLines, 'prepush: these reds are outside the change — each a sandbox refusal or a timeout on an overloaded machine, with every witness green; name them in the report:', ...outsideLines, OUTSIDE_LINE], code: 0 }
  return { lines: [...normLines, verdict.kind === 'green' ? greenLine(verdict.ran) : SANDBOX_NORM_LINE], code: 0 }
}

export type { Git } from './select.js'

function git(args: readonly string[]): string {
  return processGit.read(REPO_ROOT, args)
}

export function cleanTreeGate(read: Git): Gate | null {
  const dirty = read(['status', '--porcelain']).trim() !== ''
  const allPushed = read(['rev-list', '--count', 'HEAD', '--not', '--remotes=origin']).trim() === '0'
  return dirty || !allPushed ? null : { lines: ['prepush: clean — the tree holds no change and no unpushed commit; no check started.'], code: 0 }
}

export type Queue = (step: () => Promise<number>) => Promise<number>

export function throughQueue(run: Run, step: () => Promise<number>, queue: Queue): Promise<number> {
  return run.kind === 'full' ? queue(step) : step()
}

export function roundOf(argv: readonly string[]): string | null {
  const at = argv.indexOf(ROUND_FLAG)
  if (at === -1)
    return null
  const head = argv[at + 1]
  if (head === undefined || head.startsWith('-'))
    throw new Error(`${ROUND_FLAG} names no head the round started on`)
  return head
}

export function gateBase(read: Git, round: string | null, ci: GreenRuns): GateBase {
  return round === null ? lastGreenMain(read, ci) : { sha: round, why: 'the head the round started on' }
}

export function changesSince(read: Git, base: string): string[] {
  const paths = [...read([...CI_DIFF, base]).split('\0'), ...read(['ls-files', '--others', '--exclude-standard', '-z']).split('\0')]
  return [...new Set(paths.filter(entry => entry !== ''))].sort()
}

export function roundGate(prepush: readonly string[], head: string): string[] {
  if (!prepush.includes(PREPUSH_COMMAND))
    return [...prepush]
  return prepush.filter(command => command !== LINT_COMMAND).map(command => command === PREPUSH_COMMAND ? `${PREPUSH_COMMAND} ${ROUND_FLAG} ${head}` : command)
}

export function roundLintArgs(changed: readonly string[], exists: (file: string) => boolean): string[] {
  return changed.filter(file => exists(path.join(REPO_ROOT, file)))
}

export function lintGate(files: readonly string[], lint: (files: readonly string[]) => ProgramResult): Gate | null {
  if (files.length === 0)
    return null
  const { exitCode, startError, runError, output, errors } = lint(files)
  const broken = startError ?? runError
  if (broken !== null)
    return brokenGate(`the round's lint did not start: ${broken.message}`)
  if (exitCode === 0)
    return null
  if (exitCode === LINT_FOUND_PROBLEMS)
    return { lines: ['prepush: red — lint over the files this round changed found problems; fix them in this session and run the gate again:', output.trim()], code: 1 }
  return brokenGate(`the round's lint exited ${exitCode}: ${errors.trim()}`)
}

export function eslint(files: readonly string[], programs: Programs = processPrograms): ProgramResult {
  return programs.run(process.execPath, [ESLINT_BIN, '--no-warn-ignored', ...files], { cwd: REPO_ROOT, outputLimit: 64 * 1024 * 1024 })
}

export function contractBumpGate({ exitCode, signal, startError, runError, output, errors }: ProgramResult): Gate {
  const broken = startError ?? runError
  if (broken !== null)
    return brokenGate(`contract:bump did not start: ${broken.message}`)
  if (exitCode === null)
    return brokenGate(`contract:bump was killed by ${signal}`)
  const said = [output, errors].map(text => text.trim()).filter(text => text !== '').join('\n')
  if (exitCode === 0)
    return { lines: ['contract:bump green'], code: 0 }
  if (exitCode === CONTRACT_BUMP_UNCHECKED)
    return { lines: [`contract:bump unchecked: ${said}, CI judges`], code: 0 }
  return { lines: ['prepush: red — contract:bump is red; the push does not happen; fix it in this session and run the gate again:', said], code: 1 }
}

export function contractBump(programs: Programs = processPrograms): ProgramResult {
  return programs.run('pnpm', [...CONTRACT_BUMP_ARGS], { cwd: REPO_ROOT, outputLimit: 64 * 1024 * 1024 })
}

function sandboxLiveness(): Stale[] | null {
  const traced = runTraced(listedFiles(SANDBOX_FAILING))
  return traced === null ? null : staleInSandbox(SANDBOX_FAILING, traced.outcomes, traced.traced)
}

export function gateRecorder(round: string | null, head: string, card: BranchCard | null, record: (run: GateRun) => void, tree: string | null = null): (ran: GateOutcome) => void {
  return ran => record({ ...ran, source: sourceOf(round), round: round ?? head, card: card?.card ?? null, moduleFiles: touchesModuleFiles(card?.touches ?? []), tree })
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function drainGateRuns(spool: string, catalogs: Pick<CheckCatalogs, 'write'>, busPath?: string): number {
  const waiting = spooledGateRuns(spool)
  for (const event of waiting)
    appendBusEvent(event, catalogs, busPath)
  dropSpool(spool)
  return waiting.length
}

function drainedNote(spool: string | null, catalogs: Pick<CheckCatalogs, 'write'>, busPath: string | undefined): string {
  if (spool === null)
    return ''
  try {
    const drained = drainGateRuns(spool, catalogs, busPath)
    return drained === 0 ? '' : `; ${drained} earlier run${drained === 1 ? '' : 's'} kept in ${GATE_RUN_SPOOL} recorded with it`
  }
  catch (error) {
    return `; the runs kept in ${GATE_RUN_SPOOL} stay there (${messageOf(error)})`
  }
}

export function recordGateRun(run: GateRun, ts: string, catalogs: Pick<CheckCatalogs, 'write'>, busPath?: string, spool: string | null = null): string {
  const event = gateRunEvent(run, ts)
  try {
    appendBusEvent(event, catalogs, busPath)
    return `prepush: ${GATE_RUN} recorded on the bus — ${run.source}, ${run.mode}, ${run.seconds} s${drainedNote(spool, catalogs, busPath)}`
  }
  catch (error) {
    if (error instanceof NoBusFile)
      return `prepush: ${GATE_RUN} not recorded, no bus is reachable from here: ${JSON.stringify(event.payload)}`
    const why = `the bus took no write (${messageOf(error)})`
    if (spool === null)
      return `prepush: ${GATE_RUN} not recorded, ${why}: ${JSON.stringify(event.payload)}`
    spoolGateRun(spool, event)
    return `prepush: ${GATE_RUN} kept in ${GATE_RUN_SPOOL}, ${why}; the launch or answer node drains it into the bus when the session ends, or the next run that can write the bus records it: ${JSON.stringify(event.payload)}`
  }
}

export function busGateRunPayloads(cardId: number | null, catalogs: CheckCatalogReader, busPath: string = defaultBusPath()): unknown[] {
  return cardId === null ? [] : catalogs.read<unknown[]>(busPath, [], catalog => catalog.gateRunsOf(cardId))
}

function drainedBeforeReading(worktree: string, catalogs: Pick<CheckCatalogs, 'write'>, busPath: string | undefined): void {
  try {
    drainGateRuns(path.join(worktree, GATE_RUN_SPOOL), catalogs, busPath)
  }
  catch {}
}

export function greenGateOfCard(worktree: string, cardId: number | null, catalogs: CheckCatalogs, busPath?: string): string | null {
  drainedBeforeReading(worktree, catalogs, busPath)
  return greenGateOn(worktree, () => busGateRunPayloads(cardId, catalogs, busPath))
}

export function recordedGreenLine(tree: string): string {
  return `prepush: green — a green gate is already recorded on this tree (${tree}); the gate does not run again on the same tree, and the push may go.`
}

export function sessionRecord(log: (line: string) => void, root: string, catalogs: Pick<CheckCatalogs, 'write'>, busPath?: string): (run: GateRun) => void {
  const spool = path.join(root, GATE_RUN_SPOOL)
  return run => log(recordGateRun(run, new Date().toISOString(), catalogs, busPath, spool))
}

export interface PrepushParts {
  argv: readonly string[]
  git: Git
  ci: GreenRuns
  cruise: () => Graph
  card: (read: Git, graph: Graph) => BranchCard | null
  testText: (test: string) => string
  exists: (file: string) => boolean
  lint: (files: readonly string[]) => ProgramResult
  contractBump?: () => ProgramResult
  suite: Omit<Suite, 'log' | 'record'>
  log: (line: string) => void
  root: string
  catalogs: Pick<CheckCatalogs, 'write'>
  busPath?: string
  map?: LayerMap
  tree?: () => string | null
  recordedGreen?: (tree: string, card: BranchCard | null) => boolean
}

export async function prepush(parts: PrepushParts): Promise<number> {
  let selection: Selection
  let round: string | null
  let card: BranchCard | null
  let head: string
  try {
    round = roundOf(parts.argv)
    const clean = cleanTreeGate(parts.git)
    if (clean !== null) {
      parts.log(clean.lines.join('\n'))
      return clean.code
    }
    const base = gateBase(parts.git, round, parts.ci)
    parts.log(`prepush: the diff from ${base.why}`)
    const changed = changesSince(parts.git, base.sha)
    const graph: Graph = changed.length === 0 ? new Map() : parts.cruise()
    card = parts.card(parts.git, graph)
    selection = gateSelection(changed, graph, card, parts.testText, parts.map, SESSION_LISTS, baseTextOf(parts.git, base.sha))
    head = parts.git(['rev-parse', 'HEAD']).trim()
  }
  catch (error) {
    parts.log(brokenGate(`the CI selector did not run: ${error instanceof Error ? error.message : String(error)}`).lines.join('\n'))
    return 2
  }
  parts.log(`prepush: ${selection.changed.length} changed paths`)
  if (round !== null) {
    const linted = lintGate(roundLintArgs(selection.changed, parts.exists), parts.lint)
    if (linted !== null) {
      parts.log(linted.lines.join('\n'))
      return linted.code
    }
  }
  const tree = treeOf(parts)
  if (tree !== null && recordedGreenOn(parts, tree, card)) {
    parts.log(recordedGreenLine(tree))
    return 0
  }
  if (parts.contractBump !== undefined) {
    const bumped = contractBumpGate(parts.contractBump())
    parts.log(bumped.lines.join('\n'))
    if (bumped.code !== 0)
      return bumped.code
  }
  const record = gateRecorder(round, head, card, sessionRecord(parts.log, parts.root, parts.catalogs, parts.busPath), tree)
  const ran: GateOutcome[] = []
  const code = await testStep(selection, { ...parts.suite, log: parts.log, record: outcome => ran.push(outcome) }, card)
  ran.forEach(outcome => record({ ...outcome, verdict: verdictOfCode(code) }))
  return code
}

function treeOf(parts: Pick<PrepushParts, 'tree'>): string | null {
  try {
    return parts.tree?.() ?? null
  }
  catch {
    return null
  }
}

function recordedGreenOn(parts: Pick<PrepushParts, 'recordedGreen'>, tree: string, card: BranchCard | null): boolean {
  try {
    return parts.recordedGreen?.(tree, card) ?? false
  }
  catch {
    return false
  }
}

export function recordedGreenOfTree(catalogs: CheckCatalogReader, busPath?: string): NonNullable<PrepushParts['recordedGreen']> {
  return (tree, card) => greenOnTree(busGateRunPayloads(card?.card ?? null, catalogs, busPath), tree)
}

function machineOverloaded(): boolean {
  return machineSessions(() => false).overload() !== null
}

export function processParts(queue: Queue, catalogs: CheckCatalogs): PrepushParts {
  return {
    argv: process.argv.slice(2),
    git,
    ci: new GhCiRuns(),
    cruise,
    card: (read, graph) => cardOfBranch(read, graph, catalogs),
    testText: readTest,
    exists: existsSync,
    lint: files => eslint(files),
    contractBump: () => contractBump(),
    suite: { vitest: args => runVitest(args), liveness: sandboxLiveness, queue, overloaded: machineOverloaded },
    log: line => console.log(line),
    root: REPO_ROOT,
    catalogs,
    tree: () => workingTreeHash(REPO_ROOT),
    recordedGreen: recordedGreenOfTree(catalogs),
  }
}
