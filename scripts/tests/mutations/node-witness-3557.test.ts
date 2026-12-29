/* eslint-disable test/prefer-lowercase-title -- card #3557 asks each title to be the id of its mutation */
import type { WitnessCards } from '../../nodes/witness/witness-executor.js'
import type { ProgramEnd, Programs } from '../../ports/child-process.js'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'
import { CARD_ADMITTED, CARD_CONTINUED, CARD_SESSION_ENDED, CARD_STARTED, CARD_STOPPED } from '../../core/events/events.js'
import { realTimedShell, WitnessExecutor } from '../../nodes/witness/witness-executor.js'
import { InMemoryPrograms } from '../../ports/child-process.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const WITNESS_ROOT = path.join(REPO_ROOT, 'scripts/nodes/witness/witness-root.ts')
const PROGRAM_LIMIT_MS = 60_000
const TEST_LIMIT_MS = 90_000
const CARD = 3557
const OTHER_CARD = 3558
const PID = 4242
const MAIN = 'a'.repeat(40)
const LIMIT_MS = 40
const PAST_THE_GRACE_MS = 60_000
const STARTED_AT_MS = 1_000
const BUS_WAS_ASKED = 'the bus was asked for the witness tasks'
const KILLED: ProgramEnd = { exitCode: null, signal: 'SIGKILL', startError: null, runError: null }

const NODE_WITHOUT_A_BUS = `
  const { WitnessNode } = await import(${JSON.stringify(pathToFileURL(WITNESS_ROOT).href)})
  const db = { prepare: () => { throw new Error(${JSON.stringify(BUS_WAS_ASKED)}) } }
  const node = new WitnessNode({ db, clock: () => new Date(0), session: 'mutations', mode: 'live', env: {}, silentMs: 1, trees: {}, shell: {} }, {})
`

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function programsEndingWith(end: Promise<ProgramEnd>): Programs {
  return Object.assign(new InMemoryPrograms(), {
    start: () => ({ pid: PID, input: null, output: null, errors: null, exited: end, ended: end }),
  })
}

function saidByANodeWithoutABus(script: string): string {
  const { stdout, stderr } = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', '--input-type=module', '--eval', `${NODE_WITHOUT_A_BUS}${script}`], { cwd: REPO_ROOT, encoding: 'utf8', timeout: PROGRAM_LIMIT_MS })
  return `${stdout}${stderr}`.trim()
}

async function witnessedGreenOnMain(latestEvent: WitnessCards['latestEvent']): Promise<void> {
  const executor = new WitnessExecutor({
    cards: {
      subjectOf: cardId => ({ cardId, cardBody: 'd'.repeat(12), creates: [], acceptance: [{ criterion: 'W1: the tests pass', command: 'pnpm test' }], invariants: [] }),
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
  })
  await executor.run({ taskKey: `witness:${CARD}:-:${MAIN}`, queue: 'witness', cardId: CARD, pr: null, head: MAIN, leaseGen: 1, actor: 'worker:witness:w' })
}

it('M5547b1d0f6da49b3c7fb7fe630f070e0fcd13143c867812d4a94bf6afd6d68ad', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const kill = vi.spyOn(process, 'kill').mockReturnValue(true)
  void realTimedShell('pnpm test', '/tree', LIMIT_MS, undefined, programsEndingWith(new Promise(() => {})))
  vi.advanceTimersByTime(PAST_THE_GRACE_MS)
  expect(kill.mock.calls).toEqual([[PID, 'SIGKILL']])
})

it('Maaaab0339243cc2abc72ec95c9df91329de28c75b0aff47b8271149b4fc73a10', async () => {
  vi.spyOn(performance, 'now').mockReturnValueOnce(STARTED_AT_MS).mockReturnValue(STARTED_AT_MS + LIMIT_MS - 1)
  expect(await realTimedShell('pnpm test', '/tree', LIMIT_MS, undefined, programsEndingWith(Promise.resolve(KILLED)))).toMatchObject({ signal: 'SIGKILL', timedOut: false })
})

it('M3c027b202138a3647980b9061447e2ffa12e8b07f651d9932c8fd10afdbf7c3c', () => {
  expect(saidByANodeWithoutABus('console.log(node.identity().worker)')).toBe('worker:witness:mutations')
}, TEST_LIMIT_MS)

it('M488e6c8c0824b939f2d6af8ca74d9c60f47d9b76fbaca2a4a02f3a1f835944f4', () => {
  expect(saidByANodeWithoutABus('try { node.candidates() } catch (error) { console.log(error.message) }')).toBe(BUS_WAS_ASKED)
}, TEST_LIMIT_MS)

it('Mbfb98d1b3f4f0011380382e47232e0a4a60094df4bf42020a14206b50a275bc9', () => {
  const tasks = JSON.stringify([CARD, OTHER_CARD].map(cardId => ({ queue: 'witness', cardId })))
  expect(saidByANodeWithoutABus(`
    node.tasksAt = () => ${tasks}
    console.log(JSON.stringify(node.candidates({ cardId: ${CARD} }).map(task => task.cardId)))
  `)).toBe(JSON.stringify([CARD]))
}, TEST_LIMIT_MS)

it('Mdbb05fbed9e0d044d3b35a9f9ccc91ce914da3f6b948937915b171dc768b16de', async () => {
  const latestEvent = vi.fn<WitnessCards['latestEvent']>(() => null)
  await witnessedGreenOnMain(latestEvent)
  expect(latestEvent).toHaveBeenCalledWith({ card: CARD, types: [CARD_ADMITTED, CARD_STARTED, CARD_CONTINUED, CARD_STOPPED, CARD_SESSION_ENDED] })
})
