import type { OutsideReading } from '../../ci/sandbox-failing.js'
import type { TraceLine } from '../../ci/sandbox-refusals.js'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import { outsideTheChange, SANDBOX_FAILING } from '../../ci/sandbox-failing.js'
import { lineCiJudges, REFUSALS_CI_JUDGES, refusalsIn, REFUSED_LINE } from '../../ci/sandbox-refusals.js'

const STORE_LOCK_REFUSAL = 'store lock refused to pnpm'
const TREE_CUT_TESTS = 'scripts/tests/ports/task-start-window.test.ts'
const WITNESS = 'scripts/tests/ci/witness.test.ts'
const CHILD_PRELOAD = path.resolve(import.meta.dirname, '../../ci/sandbox-trace-child.mjs')
const CODE_LINE = 'Error: ERR_PNPM_STORE_DIR_OPEN_OPERATION_LOCK'
const SANDBOX_TEXT = [
  CODE_LINE,
  '',
  '  × installing dependencies',
  '  ╰─▶ Failed to open the store operation lock at "pnpm-store-operation-locks":',
  '      Operation not permitted (os error 1)',
  '',
].join('\n')
const FAILED_INSTALL = `Error: Command failed: pnpm install --prefer-offline\n${SANDBOX_TEXT}`
const OTHER_PNPM_ERRORS = [
  'ERR_PNPM_OUTDATED_LOCKFILE',
  'ERR_PNPM_STORE_DIR_OPEN_OPERATION_LOCK_TIMEOUT',
  'ERR_PNPM_UNEXPECTED_STORE',
]

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function readingOf(message: string): OutsideReading {
  const outcomes = [
    { file: WITNESS, name: 'holds', state: 'passed', messages: [] },
    { file: TREE_CUT_TESTS, name: 'cuts', state: 'failed', messages: [message] },
  ]
  return outsideTheChange([`${TREE_CUT_TESTS} > cuts`], outcomes, { reaches: () => false, witnesses: [WITNESS], overloaded: false })
}

function failingOnItsOwn(stderr: string): string {
  return `try { execFileSync(process.execPath, ['-e', ${JSON.stringify(`process.stderr.write(${JSON.stringify(stderr)}); process.exitCode = 1`)}], { stdio: 'pipe' }) }`
}

function refusedToStart(root: string, message: string, code: string): string {
  const refuser = path.join(root, 'refuser.mjs')
  writeFileSync(refuser, [
    `import childProcess from 'node:child_process'`,
    `childProcess.execFileSync = () => { throw Object.assign(new Error(${JSON.stringify(message)}), { code: ${JSON.stringify(code)} }) }`,
  ].join('\n'))
  return pathToFileURL(refuser).href
}

function tracedInAChild(stderr: string, refusal?: { message: string, code: string }): TraceLine[] {
  const root = mkdtempSync(path.join(tmpdir(), 'sandbox-store-lock-'))
  roots.push(root)
  const trace = path.join(root, 'trace.jsonl')
  const starter = path.join(root, 'starter.mjs')
  writeFileSync(trace, '')
  writeFileSync(starter, [
    `import { execFileSync } from 'node:child_process'`,
    `import process from 'node:process'`,
    failingOnItsOwn(stderr),
    `catch { process.exitCode = 7 }`,
  ].join('\n'))
  const before = refusal === undefined ? [] : ['--import', refusedToStart(root, refusal.message, refusal.code)]
  const run = spawnSync(process.execPath, [...before, '--import', pathToFileURL(CHILD_PRELOAD).href, starter], { encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '', SANDBOX_TRACE: trace, SANDBOX_TRACE_FILE: TREE_CUT_TESTS, SANDBOX_TRACE_TEST: 'cuts' } })
  expect(run.status, run.stderr).toBe(7)
  return readFileSync(trace, 'utf8').split('\n').filter(line => line !== '').map(line => JSON.parse(line) as TraceLine)
}

it('a pnpm store lock the sandbox refuses is a refusal CI judges', () => {
  expect(refusalsIn(SANDBOX_TEXT)).toEqual([STORE_LOCK_REFUSAL])
  expect(REFUSALS_CI_JUDGES).toContain(STORE_LOCK_REFUSAL)
  expect(lineCiJudges(FAILED_INSTALL)).toBe(CODE_LINE)
  expect(readingOf(FAILED_INSTALL)).toEqual({ outside: [{ key: `${TREE_CUT_TESTS} > cuts`, line: CODE_LINE }], real: [] })
})

it('the two tree cut tests of task-start-window are listed with the store lock refusal', () => {
  expect(SANDBOX_FAILING.filter(entry => entry.file === TREE_CUT_TESTS)).toEqual([
    { file: TREE_CUT_TESTS, test: 'the bus tree.cut path still cuts the tree', refused: STORE_LOCK_REFUSAL },
    { file: TREE_CUT_TESTS, test: 'the launch cut from a bus a window raised still cuts the tree', refused: STORE_LOCK_REFUSAL },
  ])
})

it('another pnpm error stays a red of the card', () => {
  expect(lineCiJudges(CODE_LINE)).toBe(CODE_LINE)
  for (const code of OTHER_PNPM_ERRORS) {
    const message = FAILED_INSTALL.replace('ERR_PNPM_STORE_DIR_OPEN_OPERATION_LOCK', code)
    expect(refusalsIn(message), code).toEqual([])
    expect(readingOf(message), code).toEqual({ outside: [], real: [`${TREE_CUT_TESTS} > cuts`] })
    expect(`Error: ${code}`.match(REFUSED_LINE), code).toBeNull()
  }
})

it('a failed assertion that quotes the store lock stays a red of the card', () => {
  expect(readingOf(`AssertionError: expected '${CODE_LINE}' to be ''`)).toEqual({ outside: [], real: [`${TREE_CUT_TESTS} > cuts`] })
})

it('the line filter of the trace passes the line that carries the code', () => {
  expect(refusalsIn((SANDBOX_TEXT.match(REFUSED_LINE) ?? []).join('\n'))).toEqual([STORE_LOCK_REFUSAL])
})

it('the trace of a child process records the store lock pnpm was refused, and no other pnpm error', () => {
  expect(tracedInAChild(SANDBOX_TEXT)).toEqual([{ file: TREE_CUT_TESTS, test: 'cuts', refused: CODE_LINE }])
  expect(tracedInAChild('Error: ERR_PNPM_OUTDATED_LOCKFILE\n')).toEqual([])
})

it('the trace of a child process records a program the sandbox did not let execFileSync start, and no other failure to start', () => {
  expect(tracedInAChild('', { message: 'spawnSync ps EPERM', code: 'EPERM' })).toEqual([{ file: TREE_CUT_TESTS, test: 'cuts', refused: 'spawnSync ps EPERM' }])
  expect(tracedInAChild('', { message: 'spawnSync EPERM-reader ENOENT', code: 'ENOENT' })).toEqual([])
  expect(tracedInAChild('EPERM: a line the program printed itself\n')).toEqual([])
})
