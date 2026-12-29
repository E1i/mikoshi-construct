import type { CardHeadPort, CardScope } from '../../src/card/test-runner.js'
import type { Witness } from '../../src/card/witness-fields.js'
import type { Shell, ShellResult } from './worktree.js'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pathsNamedBy } from '../../src/card/command-word.js'
import { namedAbsentOutside, testRunnerOf, withinScope } from '../../src/card/test-runner.js'
import { admittedTouchesOf, isChangeWitness, unjudgedCommand, witnessFieldsOf } from '../../src/card/witness-fields.js'
import { commandLine, GENERATED_FILES } from '../core/layout/generated-files.js'
import { processGit } from './git.js'
import { killedByTheHost } from './host-fault.js'
import { gitIn, lastLine, stageSketch, tailLines } from './worktree.js'

export const TECHNOLOGY_WORDS = ['grep', 'shell'] as const

export type { Witness }

const BRANCH_LINE = /^branch: (\S+)$/m
const PUBLISHED_MAIN = 'origin/main'

export interface CardHeadReads {
  prHead: (cardId: number) => string | null
  body: (cardId: number) => string | null
}

function carriesOwnWork(repository: string, ref: string): boolean {
  return processGit.succeeds(repository, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])
    && !processGit.succeeds(repository, ['merge-base', '--is-ancestor', ref, PUBLISHED_MAIN])
}

export function cardHeadOf(repository: string, reads: CardHeadReads): CardHeadPort {
  return (cardId) => {
    const branch = BRANCH_LINE.exec(reads.body(cardId) ?? '')?.[1]
    const refs = [reads.prHead(cardId), ...(branch === undefined ? [] : [`refs/remotes/origin/${branch}`, `refs/heads/${branch}`])]
    const head = refs.find(ref => ref !== null && carriesOwnWork(repository, ref))
    return head === undefined ? null : file => processGit.readOrNull(repository, ['show', `${head}:${file}`])
  }
}

export type Refuse = (step: string, problem: string | null) => void
export type Timer = <T>(name: string, run: () => T) => T

interface TreeContext {
  tree: string
  base: string
  log: (line: string) => void
  refuse: Refuse
}

export interface TreeRun extends TreeContext {
  shell: Shell
  time: Timer
}

export interface AsyncTreeRun extends TreeContext {
  shell: (command: string, cwd: string) => Promise<ShellResult>
  phase?: (name: string) => void
}

export const BASE_PHASE = 'P7 base'

type Commands<T> = Generator<string, T, ShellResult>

interface TreePhase {
  name: string
  commands: Commands<void>
}

export interface TreeTask {
  acceptance: Witness[]
  invariants: Witness[]
  harnessCommand: string | null
  sketchSha: string | null
  changed: string[] | null
  witnessesDir: string
  creates: string[]
}

const NOT_RUN_STATUSES = [126, 127]
const ATTACH_CARRIER_SOURCES = ['templates/ai/claude/', GENERATED_FILES.earlierCarriers.path]
const EARLIER_CARRIERS_CHECK = commandLine(GENERATED_FILES.earlierCarriers.check)
const LOCKFILE = 'pnpm-lock.yaml'
const DEPENDENCY_FILES = ['package.json', LOCKFILE]
const INSTALL = 'pnpm install --frozen-lockfile'
const WITNESSES_SUFFIX = /\.witnesses$/
const QUALITY_STEPS = 'quality:steps'
const PNPM_STEP = /^pnpm\s+(?:run\s+)?(\S+)/
const SCRIPT_HEADER = /^> \S+ (\S+)/
const NEGATION = /^!\s/
const PIPED_GREP = /^(.*[^|])\|\s*grep(\s.*)$/
const INVERT_LONG_FLAG = /\s--invert-match(?=\s|$)/g
const SHORT_FLAGS_WITH_INVERT = /\s-([A-UW-Z]*)v([A-Z]*)(?=\s|$)/gi
const NO_TEST_MATCHED = /matched no test|No test files found/
const FAILED_TESTS = /\b\d+ failed\b/
const TESTS_LINE = /^\s*Tests\s/
const ONLY_SKIPPED_TESTS = /^\s*Tests\s+\d+ skipped \(\d+\)\s*$/
// eslint-disable-next-line no-control-regex
const ANSI = /\u001B\[[0-9;]*m/g
const REFUSAL_TAIL_LINES = 6
const TAIL_JOINER = ' · '
const VITEST = /\bvitest\b/
const TEST_FILE = /^[\w./-]+\.(?:test|spec)\.[cm]?[jt]sx?$/
const TEST_NAME = /\s(?:-t|--testNamePattern)[=\s]+((?:'[^']*'|"(?:[^"\\]|\\.)*"|\\.|[^\s'"\\;|&<>])+)/
const SHELL_WORD_PIECE = /'([^']*)'|"((?:[^"\\]|\\.)*)"|\\(.)|([^'"\\]+)/g
const ESCAPED_IN_DOUBLE_QUOTES = /\\([\\"$`])/g
const TRAILING_SLASHES = /\/+$/

interface GrepWitness { witness: Witness, probe: string }

export function grepMatchProbe(command: string): string | null {
  const piped = PIPED_GREP.exec(unjudgedCommand(command).trim().replace(NEGATION, '').trim())
  if (piped === null)
    return null
  const args = piped[2]
    .replace(INVERT_LONG_FLAG, '')
    .replace(SHORT_FLAGS_WITH_INVERT, (_, before: string, after: string) => `${before}${after}` === '' ? '' : ` -${before}${after}`)
  return `${piped[1]}| grep${args} >/dev/null`
}

function grepWitnesses(witnesses: Witness[]): GrepWitness[] {
  return witnesses.flatMap((witness) => {
    const probe = grepMatchProbe(witness.command)
    return probe === null ? [] : [{ witness, probe }]
  })
}

export function grepRefusal(witness: Witness, sides: string): string {
  return `grep witness "${witness.criterion}" matches its pattern on neither ${sides}: nothing it reads prints what it looks for, so its red on the base is not red for a reason; grep where the output is written (a reporter with an outputFile writes there, not to stdout)`
}

export interface TestTarget { file: string, name: string | null }

function unquotedShellWord(word: string): string {
  return word.replace(SHELL_WORD_PIECE, (_, single?: string, double?: string, escaped?: string, bare?: string) => single ?? double?.replace(ESCAPED_IN_DOUBLE_QUOTES, '$1') ?? escaped ?? bare ?? '')
}

export function testTargetOf(command: string): TestTarget | null {
  if (!VITEST.test(command))
    return null
  const file = command.split(/\s+/).find(token => TEST_FILE.test(token))
  if (file === undefined)
    return null
  const named = TEST_NAME.exec(command)
  return { file, name: named === null ? null : unquotedShellWord(named[1]!) }
}

const SUITE_WORDS = new Set(['describe', 'suite'])
const TEST_WORDS = new Set(['it', 'test', 'bench'])
const TABLE_WORDS = new Set(['each', 'for'])
const QUOTES = new Set(['\'', '"', '`'])
const CALL_CHAIN = /[A-Z_$][\w$]*(?:\s*\.\s*[A-Z_$][\w$]*)*/iy
const CHAIN_DOT = /\s*\.\s*/
const IDENTIFIER_START = /[A-Z_$]/i
const IDENTIFIER_CHAR = /[\w$.]/
const WHITESPACE = /\s/
const INTERPOLATION = '${'
const ESCAPED = /\\(.)/g
const ESCAPED_METACHARACTER = /\\([.*+?^${}()|[\]\\])/g
const REGEX_OPERATOR = /[.*+?^${}()|[\]\\]/

type Frame = string | null | undefined

interface Scan {
  frames: Frame[]
  names: string[]
  dynamic: boolean
}

function quotedEnd(source: string, at: number): number {
  let index = at + 1
  while (index < source.length && source[index] !== source[at])
    index += source[index] === '\\' ? 2 : 1
  return index + 1
}

function commentEnd(source: string, at: number): number | null {
  if (source.startsWith('//', at)) {
    const end = source.indexOf('\n', at)
    return end === -1 ? source.length : end
  }
  if (source.startsWith('/*', at)) {
    const end = source.indexOf('*/', at + 2)
    return end === -1 ? source.length : end + 2
  }
  return null
}

function skipWhitespace(source: string, at: number): number {
  let index = at
  while (index < source.length && WHITESPACE.test(source[index]!))
    index += 1
  return index
}

function titleAt(source: string, at: number): string | null {
  const start = skipWhitespace(source, at)
  if (!QUOTES.has(source[start] ?? ''))
    return null
  const raw = source.slice(start + 1, quotedEnd(source, start) - 1)
  return source[start] === '`' && raw.includes(INTERPOLATION) ? null : raw.replace(ESCAPED, '$1')
}

function suiteTitles(frames: readonly Frame[]): string[] {
  return frames.filter((frame): frame is string => typeof frame === 'string')
}

function openCall(source: string, scan: Scan, words: string[], paren: number): void {
  const [head] = words
  const title = words.some(word => TABLE_WORDS.has(word)) ? null : titleAt(source, paren + 1)
  const declares = SUITE_WORDS.has(head!) || TEST_WORDS.has(head!)
  if (declares && title === null)
    scan.dynamic = true
  if (SUITE_WORDS.has(head!) && title !== null) {
    scan.frames.push(title)
    return
  }
  if (TEST_WORDS.has(head!) && title !== null)
    scan.names.push([...suiteTitles(scan.frames), title].join(' '))
  scan.frames.push(undefined)
}

function callAt(source: string, scan: Scan, at: number): number {
  CALL_CHAIN.lastIndex = at
  const chain = CALL_CHAIN.exec(source)![0]
  const paren = skipWhitespace(source, at + chain.length)
  const words = chain.split(CHAIN_DOT)
  if (source[paren] === '`' && (SUITE_WORDS.has(words[0]!) || TEST_WORDS.has(words[0]!)))
    scan.dynamic = true
  if (source[paren] !== '(')
    return at + chain.length
  openCall(source, scan, words, paren)
  return paren + 1
}

function closeParen(scan: Scan): void {
  if (scan.frames.length === 0)
    scan.dynamic = true
  scan.frames.pop()
}

function stepAt(source: string, scan: Scan, at: number): number {
  const char = source[at]!
  if (QUOTES.has(char))
    return quotedEnd(source, at)
  const comment = commentEnd(source, at)
  if (comment !== null)
    return comment
  if (char === '\\')
    return at + 2
  if (IDENTIFIER_START.test(char) && !IDENTIFIER_CHAR.test(source[at - 1] ?? ''))
    return callAt(source, scan, at)
  if (char === '(')
    scan.frames.push(undefined)
  if (char === ')')
    closeParen(scan)
  return at + 1
}

function scanOf(source: string): Scan {
  const scan: Scan = { frames: [], names: [], dynamic: false }
  for (let at = 0; at < source.length;)
    at = stepAt(source, scan, at)
  return { ...scan, dynamic: scan.dynamic || scan.frames.length > 0 }
}

export function declaredTestNames(source: string): string[] | null {
  const { dynamic, names } = scanOf(source)
  return dynamic ? null : names
}

export interface UnselectedWitness {
  id: string
  test: string
  file: string
  declared: string[] | null
}

function oneTestFileOf(run: string): string | null {
  if (!VITEST.test(run))
    return null
  const files = run.split(/\s+/).filter(token => TEST_FILE.test(token))
  return files.length === 1 ? files[0]! : null
}

export function unselectedWitnessesOf(cardBody: string, readHead: (file: string) => string | null): UnselectedWitness[] {
  return (witnessFieldsOf(cardBody) ?? []).flatMap((field): UnselectedWitness[] => {
    const file = oneTestFileOf(field.run)
    const test = field.test
    if (file === null || test === null)
      return []
    const source = readHead(file)
    if (source === null)
      return [{ id: field.id, test, file, declared: null }]
    const declared = declaredTestNames(source)
    return declared === null || declared.some(name => name.includes(test)) ? [] : [{ id: field.id, test, file, declared }]
  })
}

function unselectedLine(witness: UnselectedWitness): string {
  const declared = witness.declared === null ? 'the file is not in the head tree' : witness.declared.length === 0 ? 'the file declares no test' : `the file declares ${witness.declared.map(name => `"${name}"`).join(', ')}`
  return `witness ${witness.id} -t '${witness.test}' selects no test in ${witness.file}: ${declared}`
}

export function unselectedWitnessesLine(unselected: readonly UnselectedWitness[]): string {
  return unselected.map(unselectedLine).join('; ')
}

function isNegated(witness: Pick<Witness, 'command'>): boolean {
  return NEGATION.test(witness.command.trim()) || unjudgedCommand(witness.command) !== witness.command
}

export type TestOnBase = 'held' | 'absent' | 'computed'

function isRegexPattern(name: string): boolean {
  return REGEX_OPERATOR.test(name.replace(ESCAPED_METACHARACTER, ''))
}

function namedTestIn(source: string, name: string): TestOnBase {
  const title = name.replace(ESCAPED_METACHARACTER, '$1')
  const { dynamic, names } = scanOf(source)
  if (source.includes(name) || source.includes(title) || names.some(declared => declared.includes(title)))
    return 'held'
  return dynamic || isRegexPattern(name) ? 'computed' : 'absent'
}

export function testOnBase(witness: Pick<Witness, 'command'>, readBase: (file: string) => string | null): TestOnBase {
  const target = isNegated(witness) ? null : testTargetOf(witness.command)
  if (target === null)
    return 'held'
  const source = readBase(target.file)
  if (source === null)
    return 'absent'
  return target.name === null ? 'held' : namedTestIn(source, target.name)
}

function absentOnBase(tree: string, witness: Pick<Witness, 'command'>): boolean {
  return testOnBase(witness, (relative) => {
    const file = path.join(tree, relative)
    return existsSync(file) ? readFileSync(file, 'utf8') : null
  }) !== 'held'
}

function addedOnHead(tree: string, base: string, head: string | null): string[] {
  return head === null ? [] : gitIn(tree, ['diff', '--name-only', '--diff-filter=A', base, head]).split('\n').filter(file => file !== '')
}

function createdOnHead(tree: string, base: string, task: TreeTask): string[] {
  const declared = task.creates.map(entry => entry.replace(TRAILING_SLASHES, '')).filter(entry => !existsSync(path.join(tree, entry)))
  return [...new Set([...addedOnHead(tree, base, task.sketchSha), ...declared])]
}

function isCreated(tree: string, relative: string, added: readonly string[]): boolean {
  const scope = relative.replace(TRAILING_SLASHES, '')
  if (added.includes(scope))
    return true
  return !existsSync(path.join(tree, scope)) && added.some(file => file.startsWith(`${scope}/`))
}

function overCreatedPaths(tree: string, witness: Witness, added: readonly string[]): boolean {
  const created = (relative: string): boolean => isCreated(tree, relative, added)
  const named = pathsNamedBy(witness.command, relative => created(relative) || existsSync(path.join(tree, relative)))
  return named.length > 0 && named.every(created)
}

function changeWitnessReason(tree: string, witness: Witness, added: readonly string[]): string | null {
  if (isChangeWitness(witness.criterion))
    return 'as its wording states'
  return overCreatedPaths(tree, witness, added) ? 'over paths the head creates, and nothing else' : null
}

function reportsFailedTest(output: string): boolean {
  return output.replace(ANSI, '').split('\n').some(line => TESTS_LINE.test(line) && FAILED_TESTS.test(line))
}

function wasKilled(result: ShellResult): boolean {
  return killedByTheHost(result.status, null)
}

function killedRefusal(label: string, witness: Witness, result: ShellResult, where: string): string | null {
  return wasKilled(result) ? `${label} "${witness.criterion}" did not run on ${where}: the host killed it (exit ${result.status}), which is neither red nor green; run it again` : null
}

function baseRedRefusal(witness: Witness, result: ShellResult, base: string): string | null {
  if (wasKilled(result))
    return killedRefusal('witness', witness, result, `the base ${base}`)
  if (result.status === null || NOT_RUN_STATUSES.includes(result.status))
    return `witness "${witness.criterion}" did not run on the base ${base} (exit ${result.status ?? 'none'}: ${lastLine(result.output)}); red for a missing command is not red for a reason`
  if (result.status === 0)
    return `witness "${witness.criterion}" exits 0 on the clean base ${base}: it is green before any change, so no implementation can make it red`
  if (NO_TEST_MATCHED.test(result.output))
    return `witness "${witness.criterion}" matched no test on the base ${base} while its test file and name are there (${lastLine(result.output)}): a witness that runs no test is not red for a reason`
  if (!isNegated(witness) && testTargetOf(witness.command) !== null && !reportsFailedTest(result.output))
    return `witness "${witness.criterion}" exits ${result.status} on the base ${base} with no failing test (${lastLine(result.output)}): a crash or an environment error is not red for a reason`
  return null
}

export function statedBaseRefusal(witness: Witness, onBase: NonNullable<Witness['onBase']>, result: ShellResult, base: string): string | null {
  const running = result.status === 0 ? null : baseRedRefusal({ criterion: witness.criterion, command: onBase.command }, result, base)
  if (running !== null)
    return running
  const met = result.status === 0 ? onBase.stated === 'pass' : onBase.stated === 'fail' || onBase.stated === `exit:${result.status}`
  return met ? null : `witness "${witness.criterion}" exits ${result.status ?? 'without a status'} on the base ${base}, and its field states base ${onBase.stated}`
}

function outputTail(output: string): string {
  return tailLines(output.replace(ANSI, ''), REFUSAL_TAIL_LINES).split('\n').map(line => line.trim()).join(TAIL_JOINER) || 'no output'
}

function greenRefusal(label: string, witness: Witness, result: ShellResult, where: string): string | null {
  if (result.status === 0)
    return null
  return killedRefusal(label, witness, result, where) ?? `${label} "${witness.criterion}" exits ${result.status ?? 'without a status'} on ${where}: ${outputTail(result.output)}`
}

function headRefusal(label: string, witness: Witness, result: ShellResult, where: string): string | null {
  if (!wasKilled(result) && NO_TEST_MATCHED.test(result.output))
    return `${label} "${witness.criterion}" matched no test on ${where} (${lastLine(result.output)}): a witness that runs no test proves nothing`
  if (!wasKilled(result) && ranOnlySkippedTests(result.output))
    return `${label} "${witness.criterion}" skipped every test on ${where}: a witness whose tests were all skipped proves nothing`
  if (result.status === 0 && isNegated(witness) && testTargetOf(witness.command) !== null && !reportsFailedTest(result.output))
    return `${label} "${witness.criterion}" exits 0 on ${where} only because its negated test run failed with no failing test (${lastLine(result.output)}): a crash or an environment error is not the failure it names`
  return greenRefusal(label, witness, result, where)
}

function firstFailingStep(stepsScript: string, output: string): string | null {
  const steps = stepsScript.split('&&').map(step => PNPM_STEP.exec(step.trim())?.[1]).filter(step => step !== undefined)
  const started = output.split('\n').map(line => SCRIPT_HEADER.exec(line.trim())?.[1]).filter(step => step !== undefined && steps.includes(step))
  return started.at(-1) ?? null
}

function qualityStepsOf(tree: string): string {
  try {
    const manifest = JSON.parse(readFileSync(path.join(tree, 'package.json'), 'utf8')) as { scripts?: Record<string, string> }
    return manifest.scripts?.[QUALITY_STEPS] ?? ''
  }
  catch {
    return ''
  }
}

function harnessLogOf(witnessesDir: string): string {
  return witnessesDir.replace(WITNESSES_SUFFIX, '.p8.log')
}

function* harnessRefusal(run: TreeContext, task: TreeTask, where: string): Commands<string | null> {
  if (task.harnessCommand === null)
    return null
  const log = harnessLogOf(task.witnessesDir)
  rmSync(log, { force: true })
  const result = yield task.harnessCommand
  if (result.status === 0)
    return null
  writeFileSync(log, result.output)
  const step = firstFailingStep(qualityStepsOf(run.tree), result.output)
  const failing = step === null ? `no step of ${QUALITY_STEPS} named in its output` : `first failing step of ${QUALITY_STEPS}: ${step}`
  return `harness "${task.harnessCommand}" exits ${result.status ?? 'without a status'} on ${where}; ${failing}; log ${log}\n${tailLines(result.output)}`
}

function createdTestNotOnHead(witness: Pick<Witness, 'command'>, creates: readonly string[], result: ShellResult): string | null {
  const file = testTargetOf(witness.command)?.file
  return file !== undefined && withinScope(file, creates) && NO_TEST_MATCHED.test(result.output) ? file : null
}

function* headProblem(run: TreeContext, task: TreeTask, label: string, witness: Witness, where: string): Commands<string | null> {
  const result = yield witness.command
  const created = createdTestNotOnHead(witness, task.creates, result)
  if (created === null)
    return headRefusal(label, witness, result, where)
  run.log(`${label} "${witness.criterion}": not run and not red on ${where}: the head does not carry the created test yet, its filter selects no test in ${created}, which the card creates; it runs once the head carries that test`)
  return null
}

function* firstProblem<T>(items: T[], problemOf: (item: T) => Commands<string | null>): Commands<string | null> {
  for (const item of items) {
    const problem = yield* problemOf(item)
    if (problem !== null)
      return problem
  }
  return null
}

function lintTargets(tree: string, sketchChanged: string[] | null, witnessesDir: string): string[] {
  if (sketchChanged !== null)
    return sketchChanged.filter(file => /\.test\.ts$/.test(file) && existsSync(path.join(tree, file)))
  if (!existsSync(witnessesDir))
    return []
  return readdirSync(witnessesDir, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map((entry) => {
      const relative = path.relative(witnessesDir, path.join(entry.parentPath, entry.name))
      mkdirSync(path.dirname(path.join(tree, relative)), { recursive: true })
      copyFileSync(path.join(entry.parentPath, entry.name), path.join(tree, relative))
      return relative.split(path.sep).join('/')
    })
    .filter(file => /\.[cm]?[jt]sx?$/.test(file))
}

function invariantsBesideHarness(run: TreeContext, task: TreeTask): Witness[] {
  task.invariants.forEach((witness, index) => {
    if (witness.command === task.harnessCommand)
      run.log(`I${index + 1}: covered by harness`)
  })
  return task.invariants.filter(witness => witness.command !== task.harnessCommand)
}

function* lint(run: TreeContext, files: string[], label: string, where: string): Commands<void> {
  if (files.length > 0)
    run.refuse('P6', greenRefusal(label, { criterion: files.join(' '), command: '' }, yield `pnpm exec eslint ${files.join(' ')}`, where))
}

function* reinstallRefusal(run: TreeContext, sketchSha: string, where: string): Commands<string | null> {
  const { tree, base } = run
  const changed = gitIn(tree, ['diff', '--name-only', base, sketchSha, '--', ...DEPENDENCY_FILES])
  if (changed === '' || !existsSync(path.join(tree, LOCKFILE)))
    return null
  return (yield INSTALL).status === 0 ? null : `${INSTALL} failed on ${where}`
}

function* treePhases(run: TreeContext, task: TreeTask): Generator<TreePhase, void, void> {
  const { tree, base, refuse } = run
  const baseShort = base.slice(0, 7)
  const harnessRuns = task.sketchSha !== null && task.changed !== null
  const declared = harnessRuns ? invariantsBesideHarness(run, task) : task.invariants
  const added = createdOnHead(tree, base, task)
  const absent = new Set([...task.acceptance, ...declared].filter(witness => absentOnBase(tree, witness.onBase ?? witness)))
  const presentOnBase = (witnesses: Witness[]): Witness[] => witnesses.filter(witness => !absent.has(witness))
  const redOverCreated: Witness[] = []
  const unmatchedOnBase: GrepWitness[] = []
  if (existsSync(path.join(tree, LOCKFILE))) {
    yield { name: 'install', commands: (function* (): Commands<void> {
      refuse('P7', (yield INSTALL).status === 0 ? null : `${INSTALL} failed on the base ${baseShort}`)
    })() }
  }
  yield { name: BASE_PHASE, commands: (function* (): Commands<void> {
    task.acceptance.filter(witness => absent.has(witness)).forEach(witness => run.log(`witness "${witness.criterion}": red on the base ${baseShort} by absence: its test is not in the base tree; checked on the head`))
    declared.filter(witness => absent.has(witness)).forEach(witness => run.log(`invariant "${witness.criterion}": not applicable on the base ${baseShort}: new test; checked on the head only`))
    refuse('P7', yield* firstProblem(presentOnBase(task.acceptance), function* (witness) {
      if (witness.onBase !== undefined)
        return statedBaseRefusal(witness, witness.onBase, yield witness.onBase.command, baseShort)
      return baseRedRefusal(witness, yield witness.command, baseShort)
    }))
    refuse('P7', yield* firstProblem(presentOnBase(declared), function* (witness) {
      const result = yield witness.command
      const reason = result.status === 0 || wasKilled(result) ? null : changeWitnessReason(tree, witness, added)
      if (reason === null)
        return greenRefusal('invariant', witness, result, `the clean base ${baseShort}`)
      redOverCreated.push(witness)
      run.log(`invariant "${witness.criterion}": red on the base ${baseShort} ${reason}; a change witness: checked green on the head`)
      return null
    }))
    for (const grep of grepWitnesses(task.acceptance)) {
      if ((yield grep.probe).status !== 0)
        unmatchedOnBase.push(grep)
    }
  })() }
  const acceptance = [...task.acceptance, ...redOverCreated]
  const invariants = declared.filter(witness => !redOverCreated.includes(witness))
  if (task.sketchSha === null || task.changed === null) {
    unmatchedOnBase.forEach(({ witness }) => run.log(`grep witness "${witness.criterion}": not checked, Sketch: none leaves no head; red by absence until done:check probes it on the head`))
    const readyWitnessFiles = lintTargets(tree, null, task.witnessesDir)
    yield { name: 'P6 lint', commands: lint(run, readyWitnessFiles, 'lint of the ready witness files, no --fix,', 'a throwaway tree of the base') }
    run.log('positive control: none (Sketch: none)')
    return
  }
  const { sketchSha, changed } = task
  const where = `the sketch ${sketchSha.slice(0, 7)} staged on the base ${baseShort}`
  yield { name: 'P8 sketch', commands: (function* (): Commands<void> {
    stageSketch(tree, base, sketchSha)
    refuse('P8', yield* reinstallRefusal(run, sketchSha, where))
    refuse('P8', yield* firstProblem(unmatchedOnBase, function* ({ witness, probe }) {
      return (yield probe).status === 0 ? null : grepRefusal(witness, `the base ${baseShort} nor ${where}`)
    }))
    refuse('P8', yield* firstProblem(acceptance, witness => headProblem(run, task, 'positive control', witness, where)))
    refuse('P8', yield* firstProblem(invariants, witness => headProblem(run, task, 'invariant', witness, where)))
  })() }
  yield { name: 'P8 harness', commands: (function* (): Commands<void> {
    refuse('P8', yield* harnessRefusal(run, task, where))
  })() }
  yield { name: 'P6 lint', commands: (function* (): Commands<void> {
    yield* lint(run, lintTargets(tree, changed, ''), 'lint of the sketch test files, no --fix,', where)
  })() }
  if (changed.some(file => ATTACH_CARRIER_SOURCES.some(source => file.startsWith(source)))) {
    yield { name: 'P9 carriers', commands: (function* (): Commands<void> {
      refuse('P9', greenRefusal('earlier-carriers --check', { criterion: 'the known set', command: EARLIER_CARRIERS_CHECK }, yield EARLIER_CARRIERS_CHECK, where))
    })() }
  }
}

function runCommands(commands: Commands<void>, shell: (command: string) => ShellResult): void {
  let step = commands.next()
  while (!step.done)
    step = commands.next(shell(step.value))
}

async function runCommandsAsync(commands: Commands<void>, shell: (command: string) => Promise<ShellResult>): Promise<void> {
  let step = commands.next()
  while (!step.done)
    step = commands.next(await shell(step.value))
}

export function runOnTree(run: TreeRun, task: TreeTask): void {
  for (const { name, commands } of treePhases(run, task))
    run.time(name, () => runCommands(commands, command => run.shell(command, run.tree)))
}

export async function runOnTreeAsync(run: AsyncTreeRun, task: TreeTask): Promise<void> {
  for (const { name, commands } of treePhases(run, task)) {
    run.phase?.(name)
    await runCommandsAsync(commands, command => run.shell(command, run.tree))
  }
}

export interface ReplacementField { id: string, run: string, test: null, head: 'pass', base: 'fail', proves: string }

export function cardScopeOfAdmitted(cardId: number, text: string, creates: readonly string[]): CardScope | null {
  const touches = admittedTouchesOf(cardId, text)
  return touches.length === 0 ? null : { touches, creates: [...creates] }
}

export function namedOutsideTheCard(tree: string, witness: Witness, scope: CardScope | null, changed: readonly string[]): string[] {
  if (scope === null)
    return []
  return namedAbsentOutside(unjudgedCommand(witness.onBase?.command ?? witness.command), scope, file => !existsSync(path.join(tree, file)), changed)
}

function ranNoTests(command: string, output: string): boolean {
  return testRunnerOf(command)?.ranNoTests(output) === true
}

function ranOnlySkippedTests(output: string): boolean {
  const summary = output.replace(ANSI, '').split('\n').filter(line => TESTS_LINE.test(line))
  return summary.length > 0 && summary.every(line => ONLY_SKIPPED_TESTS.test(line))
}

export function selectedNoTest(command: string, output: string): boolean {
  return ranNoTests(command, output) || ranOnlySkippedTests(output)
}

export interface BaseRun { command: string, output: string }

export function witnessesFindingNoTest(witnesses: readonly Witness[], onBase: readonly BaseRun[]): Witness[] {
  const foundNoTest = new Set(onBase.filter(run => ranNoTests(run.command, run.output)).map(run => run.command))
  return witnesses.filter(witness => foundNoTest.has(witness.command) || (witness.onBase !== undefined && foundNoTest.has(witness.onBase.command)))
}

export interface RedOnMainProposal { replacement: ReplacementField[] | null, files: string[] }

const RENDERED_ID = /^(W[1-9]\d*): /

function witnessIdOf(witness: Witness, witnesses: readonly Witness[]): string {
  return RENDERED_ID.exec(witness.criterion.trim())?.[1] ?? `W${witnesses.indexOf(witness) + 1}`
}

export function redOnMainProposal(unfit: readonly Witness[], witnesses: readonly Witness[], changed: readonly string[]): RedOnMainProposal {
  const runnable = [...unfit, ...witnesses].flatMap((witness) => {
    const runner = testRunnerOf(witness.command)
    return runner === null ? [] : [{ runner, command: witness.command }]
  })[0]
  if (runnable === undefined || unfit.length === 0)
    return { replacement: null, files: [] }
  const files = changed.filter(file => runnable.runner.isTestFile(file))
  const run = files.length === 0 ? null : runnable.runner.retargeted(unjudgedCommand(runnable.command), files)
  const replacement: ReplacementField | null = run === null ? null : { id: witnessIdOf(unfit[0]!, witnesses), run, test: null, head: 'pass', base: 'fail', proves: `the card's own tests ${files.join(', ')} fail on main and pass on its head` }
  return { replacement: replacement === null ? null : [replacement], files }
}
