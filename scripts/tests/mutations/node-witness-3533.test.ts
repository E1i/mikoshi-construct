/* eslint-disable test/prefer-lowercase-title -- card #3533 asks each title to be the id of its mutation */
import type { TimedShellResult, WitnessCards, WitnessOutcome } from '../../nodes/witness/witness-executor.js'
import type { ProgramEnd, Programs } from '../../ports/child-process.js'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CARD_ADMITTED, CARD_CONTINUED, CARD_SESSION_ENDED, CARD_STARTED, CARD_STOPPED } from '../../core/events/events.js'
import { realTimedShell, WitnessExecutor } from '../../nodes/witness/witness-executor.js'
import { InMemoryPrograms } from '../../ports/child-process.js'
import { STAMP_ENV } from '../../supervisor/stamp.js'

const SERVE = { command: 'node server.mjs', url: 'http://127.0.0.1:9/' }
const serving = vi.hoisted(() => ({ readyTimeoutMs: 0 }))

vi.mock('../../ports/serve-record.js', () => ({ serveRecordAt: () => ({ ...SERVE, ...serving }) }))

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const WITNESS_ROOT = path.join(REPO_ROOT, 'scripts/nodes/witness/witness-root.ts')
const PROGRAM_LIMIT_MS = 60_000
const TEST_LIMIT_MS = 90_000
const LONG_ENOUGH_TO_EXIT_MS = 5_000
const CARD = 3533
const PID = 4242
const MAIN = 'a'.repeat(40)
const FULL_BUFFER = 1 << 28
const BROWSER_WITNESS = `node scripts/construct/browser-lab.mjs page ${SERVE.url}`
const ENDED_WELL: ProgramEnd = { exitCode: 0, signal: null, startError: null, runError: null }
const FAILED: ProgramEnd = { ...ENDED_WELL, exitCode: 1 }

interface HeldProgram {
  programs: Programs
  output: PassThrough
  errors: PassThrough
  exit: (end: ProgramEnd) => void
}

beforeEach(() => {
  vi.spyOn(process, 'kill').mockReturnValue(true)
  vi.stubGlobal('fetch', async () => Promise.reject(new Error('nothing answers')))
})

afterEach(() => {
  serving.readyTimeoutMs = 0
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function heldProgram(): HeldProgram {
  let exit: (end: ProgramEnd) => void = () => {}
  const ended = new Promise<ProgramEnd>((resolve) => {
    exit = resolve
  })
  const [output, errors] = [new PassThrough(), new PassThrough()]
  const programs: Programs = Object.assign(new InMemoryPrograms(), {
    start: () => ({ pid: PID, input: null, output, errors, exited: ended, ended }),
  })
  return { programs, output, errors, exit: end => exit(end) }
}

async function endOfACommandSaying(length: number): Promise<Pick<TimedShellResult, 'status' | 'timedOut'>> {
  const held = heldProgram()
  const run = realTimedShell('pnpm test', '/tree', PROGRAM_LIMIT_MS, undefined, held.programs)
  held.output.emit('data', 'x'.repeat(length))
  held.exit(ENDED_WELL)
  const { status, timedOut } = await run
  return { status, timedOut }
}

async function witnessedOnMain(command: string, programs: Programs, latestEvent: WitnessCards['latestEvent'] = () => null): Promise<WitnessOutcome> {
  const executor = new WitnessExecutor({
    cards: {
      subjectOf: cardId => ({ cardId, cardBody: 'd'.repeat(12), creates: [], acceptance: [{ criterion: 'W1: the page is there', command }], invariants: [] }),
      eventsOf: () => [],
      latestEvent,
      pullRequestsOf: () => [],
      closedWaitIds: () => [],
    },
    tasks: {
      assertHeld: () => {},
      complete: () => {},
      fail: () => 'queued',
      appendEvent: () => true,
      openOwnerWait: () => 'Q1',
      recordChildStarted: () => true,
      recordChildEnded: () => true,
      isStaleLease: () => false,
      baseOfKey: () => undefined,
      instanceOf: () => ({ instance: 'i-1', generation: 'g-1' }),
      budgetMs: PROGRAM_LIMIT_MS,
    },
    env: {},
    clock: () => new Date('2026-12-29T10:00:00.000Z'),
    trees: { baseOf: async () => MAIN, withTree: async (_base, run) => run('/no/such/tree') },
    shell: async () => ({ status: 0, output: '', signal: null, timedOut: false }),
    log: () => {},
    programs,
  })
  return executor.run({ taskKey: `witness:${CARD}:-:${MAIN}`, queue: 'witness', cardId: CARD, pr: null, head: MAIN, leaseGen: 1, actor: 'worker:witness:w' })
}

async function detailOfAServerThatFailedSaying(said: string): Promise<string> {
  serving.readyTimeoutMs = LONG_ENOUGH_TO_EXIT_MS
  const held = heldProgram()
  held.errors.write(said)
  held.exit(FAILED)
  const outcome = await witnessedOnMain(BROWSER_WITNESS, held.programs)
  return outcome.kind === 'recorded' ? outcome.detail : outcome.kind
}

it('Mc0fe680e44bb03bad46ebfb776a92876da162184da5132459c8b2a3c368ae0aa', async () => {
  expect(await endOfACommandSaying(FULL_BUFFER)).toEqual({ status: 0, timedOut: false })
})

it('M87c17d9e102ea5600585f7ec5ad2bb4fcd7b0ec99a334b3a8f266fe0f7244d25', async () => {
  expect(await endOfACommandSaying(FULL_BUFFER + 1)).toEqual({ status: null, timedOut: true })
})

it('M623c4c9a1798ba8c9ac78b9c573e5d43f815397f7ed19633ab6d7955c72d8ec8', async () => {
  expect(await detailOfAServerThatFailedSaying('the port is taken')).toContain(`exited before ${SERVE.url} answered: the port is taken`)
})

it('M2b7ede162de4c7749f4f693632dd740ad1eaaa64701c5dc002ff3de267a0634c', async () => {
  expect(await detailOfAServerThatFailedSaying('\nthe port is taken\n')).toContain(`answered: the port is taken, so "${BROWSER_WITNESS}" did not run`)
})

it('Mdf8d9c560ce5360a2bb17ac1afb79dd0ae0ad949b510207a4363f1a457c2d898', async () => {
  const held = heldProgram()
  const seen: unknown[] = []
  vi.mocked(process.kill).mockImplementation((target, signal) => {
    seen.push([target, signal])
    if (signal === 'SIGTERM') {
      setImmediate(() => {
        seen.push('exited')
        held.exit(ENDED_WELL)
      })
    }
    return true
  })
  await witnessedOnMain(BROWSER_WITNESS, held.programs)
  expect(seen).toEqual([[-PID, 'SIGTERM'], 'exited', [-PID, 'SIGKILL']])
})

it('M4a31552d2650bb4c8f102dbb87a9e32e8d6324fd3b1c7f6a258eba54bb987e32', async () => {
  const held = heldProgram()
  held.exit(ENDED_WELL)
  await witnessedOnMain(BROWSER_WITNESS, held.programs)
  expect(held.errors.destroyed).toBe(true)
})

it('Mdbb05fbed9e0d044d3b35a9f9ccc91ce914da3f6b948937915b171dc768b16de', async () => {
  const latestEvent = vi.fn<WitnessCards['latestEvent']>(() => null)
  await witnessedOnMain('pnpm test', new InMemoryPrograms(), latestEvent)
  expect(latestEvent).toHaveBeenCalledWith({ card: CARD, types: [CARD_ADMITTED, CARD_STARTED, CARD_CONTINUED, CARD_STOPPED, CARD_SESSION_ENDED] })
})

it('Mc92381c6f479c838a47b7fe3e851e3563eded9c95ea6109626b5bf3b369b6216', () => {
  const { stdout, stderr } = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', WITNESS_ROOT], { cwd: REPO_ROOT, env: { ...process.env, [STAMP_ENV]: '1' }, encoding: 'utf8', timeout: PROGRAM_LIMIT_MS })
  expect(`${stdout}${stderr}`).toMatch(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z \[bus:witness\]/)
}, TEST_LIMIT_MS)
