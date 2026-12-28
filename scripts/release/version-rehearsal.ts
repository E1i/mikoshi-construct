import type { ProgramFailure, ProgramResult, Programs } from '../ports/child-process.js'
import type { StepEnd } from '../ports/tree-publish.js'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { processPrograms } from '../ports/child-process.js'
import { killedAgainLine, launchLine, repairedStep } from '../ports/tree-publish.js'
import { CHANGESET_DIR, pendingChangesets } from './changesets.js'
import { isVersionPr } from './version-pr-guard.js'

export const VERSIONED_TREE_TESTS = [
  'tests/changesets-one-line.test.ts',
  'tests/release-notes.test.ts',
  'tests/release-notes-pending.test.ts',
  'tests/docs-pending-build.test.ts',
] as const

export const SNAPSHOT_STEP = 'snapshot'
export const VERSION_STEP = 'version-packages'
export const PRIVACY_STEP = 'privacy:check'
export const TEST_STEP = 'vitest'
export const OFFLINE_CHANGELOG = '@changesets/cli/changelog'
export const GIT_STEP_MS = 60_000
export const PACKAGE_STEP_MS = 180_000

const CHANGESET_CONFIG = path.join(CHANGESET_DIR, 'config.json')
const VERSION_LAUNCHER = 'changeset'
const OUTPUT_TAIL_LINES = 40
const VIOLATION_FILE = /^(\S+?):\d+: /m
const SNAPSHOT_ARCHIVE = 'head.tar'
const SNAPSHOT_IDENTITY = ['-c', 'user.name=version-rehearsal', '-c', 'user.email=version-rehearsal@example.invalid', '-c', 'commit.gpgsign=false']
const OUTPUT_LIMIT = 1 << 28

export interface RehearsalOptions {
  root: string
  modules?: string
  tests?: readonly string[]
  progress?: (line: string) => void
  packageStepMs?: number
  programs?: Programs
}

export type RehearsalVerdict
  = | { passed: true, lines: string[] }
    | { passed: false, step: string, file: string | null, lines: string[] }

interface PackageLaunch { launcher: string, owner: string }

interface Ran { status: number | null, output: string, timedOutAfter: number | null }

interface CommandEnd extends StepEnd { said: string, failure: ProgramFailure | null }

function ranOf({ status, said, failure }: CommandEnd, timeoutMs: number, killed: string): Ran {
  return { status, output: `${said}${failure === null ? '' : `\n${failure.message}`}${killed}`, timedOutAfter: failure?.code === 'ETIMEDOUT' ? timeoutMs : null }
}

function withoutItsOwnStop({ exitCode, signal, startError, runError, output, errors }: ProgramResult): CommandEnd {
  const failure = startError ?? runError
  return { status: exitCode, signal: failure === null ? signal : null, said: `${output}${errors}`, failure }
}

function command(programs: Programs, program: string, args: readonly string[], cwd: string, timeoutMs: number, { launcher, owner }: PackageLaunch = { launcher: launchLine([program, ...args]), owner: cwd }): Ran {
  const { end, killedAgain } = repairedStep(launcher, owner, () => withoutItsOwnStop(programs.run(program, args, { cwd, timeoutMs, endSignal: 'SIGKILL', outputLimit: OUTPUT_LIMIT, env: { ...process.env, CI: 'true', GIT_TERMINAL_PROMPT: '0' } })))
  return ranOf(end, timeoutMs, killedAgainLine(killedAgain))
}

function tail(output: string): string[] {
  return output.trimEnd().split('\n').slice(-OUTPUT_TAIL_LINES).map(line => `  ${line}`)
}

function readOffline(tree: string): void {
  const file = path.join(tree, CHANGESET_CONFIG)
  const config = JSON.parse(readFileSync(file, 'utf8')) as { changelog?: unknown }
  writeFileSync(file, `${JSON.stringify({ ...config, changelog: OFFLINE_CHANGELOG }, null, 2)}\n`)
}

function red(step: string, file: string | null, lines: string[]): RehearsalVerdict {
  return { passed: false, step, file, lines: [`version rehearsal is red at ${step}${file === null ? '' : `, ${file}`}:`, ...lines] }
}

function failedRun(step: string, file: string | null, ran: Ran, cause = ''): RehearsalVerdict {
  if (ran.timedOutAfter !== null)
    return red(step, file, [`  ${step} was stopped after ${ran.timedOutAfter / 1000}s with no result; nothing in the rehearsal may wait without bound`, ...tail(ran.output)])
  return red(step, file, [...(cause === '' ? [] : [`  ${cause}`]), ...tail(ran.output)])
}

export const NOTHING_TO_REHEARSE = `version rehearsal is green: no pending changeset under ${CHANGESET_DIR}, so there is nothing to rehearse and no ${VERSION_STEP} step ran.`

function snapshotFailure(programs: Programs, root: string, scratch: string, tree: string): Ran | null {
  const steps: [string, readonly string[], string][] = [
    ['git', ['-C', root, 'archive', '--format=tar', '-o', path.join(scratch, SNAPSHOT_ARCHIVE), 'HEAD'], scratch],
    ['tar', ['-x', '-f', path.join(scratch, SNAPSHOT_ARCHIVE), '-C', tree], scratch],
    ['git', ['init', '--quiet', '--initial-branch=main'], tree],
    ['git', ['add', '--all'], tree],
    ['git', [...SNAPSHOT_IDENTITY, 'commit', '--quiet', '--no-verify', '-m', 'version rehearsal of HEAD'], tree],
  ]
  for (const [program, args, cwd] of steps) {
    const ran = command(programs, program, args, cwd, GIT_STEP_MS)
    if (ran.status !== 0)
      return { ...ran, output: `${program} ${args.join(' ')}\n${ran.output}` }
  }
  return null
}

function versionedTreeVerdict(programs: Programs, tree: string, owner: string, tests: readonly string[], progress: (line: string) => void, packageStepMs: number): RehearsalVerdict {
  if (pendingChangesets(readdirSync(path.join(tree, CHANGESET_DIR))).length === 0)
    return { passed: true, lines: [NOTHING_TO_REHEARSE] }
  progress(`version rehearsal: ${VERSION_STEP}`)
  const version = command(programs, 'pnpm', ['run', VERSION_STEP], tree, packageStepMs, { launcher: launchLine([VERSION_LAUNCHER]), owner })
  if (version.status !== 0)
    return failedRun(VERSION_STEP, null, version)
  const unconsumed = pendingChangesets(readdirSync(path.join(tree, CHANGESET_DIR)))
  if (unconsumed.length > 0)
    return red(VERSION_STEP, `${CHANGESET_DIR}/${unconsumed[0]}`, ['  the version step left these changesets unconsumed, so nothing was rehearsed:', ...unconsumed.map(file => `  ${CHANGESET_DIR}/${file}`), ...tail(version.output)])

  progress(`version rehearsal: ${PRIVACY_STEP}`)
  const privacy = command(programs, 'pnpm', ['run', PRIVACY_STEP], tree, packageStepMs)
  if (privacy.status !== 0)
    return failedRun(PRIVACY_STEP, privacy.timedOutAfter === null ? VIOLATION_FILE.exec(privacy.output)?.[1] ?? null : null, privacy)

  for (const test of tests) {
    progress(`version rehearsal: ${TEST_STEP} ${test}`)
    const ran = command(programs, 'pnpm', ['exec', TEST_STEP, 'run', test], tree, packageStepMs, { launcher: launchLine([TEST_STEP]), owner })
    if (ran.status !== 0)
      return failedRun(TEST_STEP, test, ran)
  }

  return {
    passed: true,
    lines: [`version rehearsal is green: ${[VERSION_STEP, PRIVACY_STEP, ...tests].join(', ')}.`],
  }
}

export function rehearseVersion({ root, modules = path.join(root, 'node_modules'), tests = VERSIONED_TREE_TESTS, progress = () => {}, packageStepMs = PACKAGE_STEP_MS, programs = processPrograms }: RehearsalOptions): RehearsalVerdict {
  const scratch = mkdtempSync(path.join(tmpdir(), 'construct-version-rehearsal-'))
  const tree = path.join(scratch, 'tree')
  try {
    progress(`version rehearsal: ${SNAPSHOT_STEP} of HEAD into a one-commit repository, so the version step reads no history and fetches nothing`)
    mkdirSync(tree)
    const failed = snapshotFailure(programs, root, scratch, tree)
    if (failed !== null)
      return failedRun(SNAPSHOT_STEP, null, failed, `no one-commit snapshot of HEAD could be made under ${scratch}`)
    symlinkSync(modules, path.join(tree, 'node_modules'), 'dir')
    readOffline(tree)
    return versionedTreeVerdict(programs, tree, path.dirname(realpathSync(modules)), tests, progress, packageStepMs)
  }
  finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

function main(): void {
  const headRef = process.env.GITHUB_HEAD_REF
  if (isVersionPr(headRef)) {
    console.log(`${headRef} is the version pull request; its own tree is the versioned one, nothing to rehearse.`)
    return
  }
  const verdict = rehearseVersion({ root: process.cwd(), progress: console.log })
  const write = verdict.passed ? console.log : console.error
  write(verdict.lines.join('\n'))
  process.exitCode = verdict.passed ? 0 : 1
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  main()
