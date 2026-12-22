import type { Graph } from '../../ci/layers.js'
import type { BranchCard, Git, PrepushParts } from '../../ci/prepush.js'
import type { VitestRun } from '../../ci/test-command.js'
import { mkdtempSync, rmSync } from 'node:fs'
import os, { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { everyWitnessIsRead } from '../../ci/card-runs.js'
import { OUTSIDE_LINE, prepush, prepushGate, processParts, testsVerdict } from '../../ci/prepush.js'
import { CAPABILITIES } from '../../ci/sandbox-failing.js'
import { lineCiJudges } from '../../ci/sandbox-refusals.js'
import { MACHINE_DIR_VARIABLE, setMachineLimit } from '../../core/machine-sessions.js'
import { InMemoryCi } from '../../ports/ci-reading.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
const PRINT = 'scripts/notes/print.ts'
const WITNESS = 'scripts/tests/notes/print.test.ts'
const TOUCHED = 'scripts/tests/notes/touched.test.ts'
const REVIEWER = 'scripts/tests/bus/reviewer.test.ts'
const MATRIX = 'scripts/tests/ci/check-matrix.test.ts'
const HEAD = 'e'.repeat(40)

const WORKTREE_LINE = 'fatal: could not create directory of \'/repo/.git/worktrees/prepared\': Operation not permitted'
const WORKTREE_REFUSED = `Error: Command failed: git -C /repo worktree add --detach /tmp/prepared ${HEAD}\nPreparing worktree (detached HEAD eeeeeeeee)\n${WORKTREE_LINE}\n\n    at execute (/repo/scripts/ports/git.ts:173:36)`
const TIMEOUT_LINE = 'Test timed out in 180000ms'
const TIMED_OUT = `Error: ${TIMEOUT_LINE}.\nIf this is a long-running test, pass a timeout value as the last argument or configure it globally with "testTimeout".`
const ASSERTION = 'AssertionError: expected 1 to be 2 // Object.is equality'

function noBus(): never {
  throw new Error('no bus here')
}

interface Ran { file: string, title?: string, messages?: string[], state?: string }

function vitestRan(...ran: Ran[]): VitestRun {
  return {
    status: ran.some(test => test.messages !== undefined) ? 1 : 0,
    error: null,
    report: { testResults: ran.map(({ file, title = 'holds', messages, state = messages === undefined ? 'passed' : 'failed' }) => ({ name: path.join(REPO_ROOT, file), status: state, assertionResults: [{ ancestorTitles: [], title, status: state, failureMessages: messages ?? [] }] })) },
  }
}

const GREEN_WITNESS: Ran = { file: WITNESS }
const REFUSED: Ran = { file: REVIEWER, messages: [WORKTREE_REFUSED, WORKTREE_REFUSED] }
const TIMEOUT: Ran = { file: MATRIX, messages: [TIMED_OUT] }
const QUOTED_TIMEOUT = `Error: the child said: ${TIMEOUT_LINE}`

interface Bench { ran: readonly Ran[], overloaded?: boolean, touches?: readonly string[], card?: boolean, witnesses?: string[], witnessesUnread?: boolean }

async function gateOf({ ran, overloaded = false, touches = [PRINT, WITNESS], card = true, witnesses = [WITNESS], witnessesUnread }: Bench): Promise<{ code: number, output: string }> {
  const lines: string[] = []
  const git: Git = (args) => {
    if (args[0] === 'status')
      return ` M ${PRINT}`
    if (args[0] === 'diff')
      return `${PRINT}\0`
    return args[0] === 'rev-parse' ? HEAD : ''
  }
  const graph: Graph = new Map([[PRINT, []], ...[WITNESS, TOUCHED, REVIEWER, MATRIX].map((test): [string, string[]] => [test, [PRINT]])])
  const own: BranchCard = { kind: 'card', card: 3062, touches, witnesses, witnessesUnread, reading: { layers: [], paths: [], tests: [] } }
  const parts: PrepushParts = {
    argv: ['--round', HEAD],
    git,
    ci: new InMemoryCi({ runsOnMain: [] }),
    cruise: () => graph,
    card: () => card ? own : null,
    testText: () => '',
    exists: () => false,
    lint: () => { throw new Error('no file to lint') },
    suite: { vitest: () => vitestRan(...ran), liveness: () => [], queue: async step => step(), capabilities: async () => new Set(CAPABILITIES), overloaded: () => overloaded },
    log: line => lines.push(line),
    root: path.join(REPO_ROOT, 'no-such-tree'),
    bus: { open: noBus, appendEvent: noBus },
    busPath: path.join(REPO_ROOT, 'no-such-tree', 'bus.db'),
    map: { files: {}, folders: {} },
  }
  const code = await prepush(parts)
  return { code, output: lines.join('\n') }
}

const roots: string[] = []

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

describe('the gate names the reds a sandbox refusal or an overloaded machine makes', () => {
  it('a red only from a sandbox refusal or a timeout under load outside the touches lets the push go and names the test and its line', async () => {
    const { code, output } = await gateOf({ ran: [GREEN_WITNESS, REFUSED, TIMEOUT], overloaded: true })

    expect(output).toContain(`outside the change: ${REVIEWER} > holds — ${WORKTREE_LINE}; CI judges`)
    expect(output).toContain(`outside the change: ${MATRIX} > holds — ${TIMEOUT_LINE}; CI judges`)
    expect(output).toContain(OUTSIDE_LINE)
    expect(output).not.toContain('failed: ')
    expect(output).not.toContain('sandbox norm')
    expect(code).toBe(0)
    expect((await gateOf({ ran: [GREEN_WITNESS, REFUSED] })).code).toBe(0)
  })

  it('a failed assertion, a red inside the touches, a red witness or a timeout with no load keeps the push back', async () => {
    const kept: Record<string, Bench & { failed: string }> = {
      'a failed assertion beside a refusal': { ran: [GREEN_WITNESS, REFUSED, { file: MATRIX, messages: [ASSERTION] }], failed: MATRIX },
      'an assertion that quotes a refusal': { ran: [GREEN_WITNESS, { file: REVIEWER, messages: [`AssertionError: ${WORKTREE_LINE}: expected 128 to be +0`] }], failed: REVIEWER },
      'a timeout whose retry failed an assertion': { ran: [GREEN_WITNESS, { file: MATRIX, messages: [TIMED_OUT, ASSERTION] }], failed: MATRIX },
      'a red with no message': { ran: [GREEN_WITNESS, { file: MATRIX, messages: [] }], failed: MATRIX },
      'a red inside the touches': { ran: [GREEN_WITNESS, { file: TOUCHED, messages: [TIMED_OUT] }], touches: ['scripts/tests/notes/**'], failed: TOUCHED },
      'a red witness': { ran: [{ file: WITNESS, messages: [TIMED_OUT] }, TIMEOUT], touches: [PRINT], failed: MATRIX },
      'a witness that did not run': { ran: [TIMEOUT], failed: MATRIX },
      'a skipped witness': { ran: [{ file: WITNESS, state: 'skipped' }, TIMEOUT], failed: MATRIX },
      'a witness file with one passed and one failed test': { ran: [GREEN_WITNESS, { file: WITNESS, title: 'breaks', messages: [ASSERTION] }, TIMEOUT], failed: MATRIX },
      'a green witness beside one that did not run': { ran: [GREEN_WITNESS, TIMEOUT], witnesses: [WITNESS, TOUCHED], failed: MATRIX },
      'a green witness beside a red one': { ran: [GREEN_WITNESS, { file: TOUCHED, messages: [ASSERTION] }, TIMEOUT], witnesses: [WITNESS, TOUCHED], failed: MATRIX },
      'a card with no witness the gate can read': { ran: [GREEN_WITNESS, REFUSED], witnesses: [], failed: REVIEWER },
      'a green test witness beside one the gate cannot read': { ran: [GREEN_WITNESS, REFUSED], witnessesUnread: true, failed: REVIEWER },
      'an error that only quotes a timeout': { ran: [GREEN_WITNESS, { file: MATRIX, messages: [QUOTED_TIMEOUT] }], failed: MATRIX },
      'a timeout with no load': { ran: [GREEN_WITNESS, TIMEOUT], overloaded: false, failed: MATRIX },
      'a refusal with no card': { ran: [GREEN_WITNESS, REFUSED], card: false, failed: REVIEWER },
    }
    for (const [name, { failed, ...bench }] of Object.entries(kept)) {
      const { code, output } = await gateOf({ overloaded: true, ...bench })
      expect(code, name).toBe(1)
      expect(output, name).toContain(`failed: ${failed} > holds`)
      expect(output, name).not.toContain(OUTSIDE_LINE)
    }
  })

  it('a witness is read only when it is a vitest run of test files', () => {
    const line = (...runs: string[]): string => `Do it.\n\nwitnesses: ${JSON.stringify(runs.map((run, at) => ({ id: `W${at + 1}`, run, head: 'pass', base: 'fail', proves: 'the law' })))}`
    const vitest = `pnpm exec vitest run ${WITNESS}`

    for (const text of [line(vitest), line(vitest, `${vitest} ${TOUCHED}`), line(`${vitest} -t 'holds two words'`)])
      expect(everyWitnessIsRead(text), text).toBe(true)
    for (const text of [line('pnpm contract:check'), line(vitest, 'pnpm contract:check'), line(`${vitest} && pnpm contract:check`), line(`! ${vitest}`), 'witnesses: [not json', 'Do it.'])
      expect(everyWitnessIsRead(text), text).toBe(false)
  })

  it('a red test file the change itself holds is not outside it, though the touches do not name it', () => {
    const verdict = testsVerdict(vitestRan(GREEN_WITNESS, REFUSED), REPO_ROOT)
    const card = { touches: [PRINT], witnesses: [WITNESS], overloaded: false }

    expect(prepushGate([PRINT, REVIEWER], () => verdict, () => [], undefined, card).code).toBe(1)
    expect(prepushGate([PRINT], () => verdict, () => [], undefined, card).code).toBe(0)
  })

  it('only a network, registry or git worktree refusal is CI\'s to judge', () => {
    const judged = [
      WORKTREE_LINE,
      'npm error 403 403 Forbidden - GET https://registry.npmjs.org/left-pad',
      'Error: getaddrinfo ENOTFOUND registry.npmjs.org',
      'ERR_PNPM_FETCH_403  GET https://registry.npmjs.org/left-pad: Forbidden - 403',
      'Error: connect EPERM 104.16.1.35:443 - Local (0.0.0.0:0)',
      'Error: listen EPERM: operation not permitted 127.0.0.1',
    ]
    for (const line of judged)
      expect(lineCiJudges(`first line\n${line}\nlast line`)).toBe(line)
    expect(lineCiJudges(WORKTREE_LINE)).toBe(WORKTREE_LINE)
    for (const line of ['Error: spawnSync ps EPERM', 'fatal: could not create directory of \'/repo/build\': Operation not permitted', 'Error: getaddrinfo ENOTFOUND example.test'])
      expect(lineCiJudges(line)).toBeNull()
  })

  it('the gate of a session reads the load limit of the machine', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'gate-load-'))
    roots.push(dir)
    setMachineLimit(dir, 1, 2)
    vi.stubEnv(MACHINE_DIR_VARIABLE, dir)
    vi.spyOn(os, 'availableParallelism').mockReturnValue(8)
    const load = vi.spyOn(os, 'loadavg')
    const { overloaded } = processParts(async step => step(), { open: noBus, openReadOnly: noBus, appendEvent: noBus, events: noBus }).suite

    load.mockReturnValue([15, 0, 0])
    expect(overloaded?.()).toBe(false)
    load.mockReturnValue([16, 0, 0])
    expect(overloaded?.()).toBe(true)
  })
})
