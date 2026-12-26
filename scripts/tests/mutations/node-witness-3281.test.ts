/* eslint-disable test/prefer-lowercase-title -- card #3281 asks each title to be the id of its mutation */
import type { ProgramEnd, Programs } from '../../ports/child-process.js'
import { Buffer } from 'node:buffer'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import { PassThrough } from 'node:stream'
import { pathToFileURL } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'
import { realTimedShell } from '../../nodes/witness/witness-executor.js'
import { InMemoryPrograms } from '../../ports/child-process.js'
import { STAMP_ENV } from '../../supervisor/stamp.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const WITNESS_ROOT = path.join(REPO_ROOT, 'scripts/nodes/witness/witness-root.ts')
const PROGRAM_LIMIT_MS = 60_000
const TEST_LIMIT_MS = 90_000
const CARD = 3281
const OTHER_CARD = 3282
const PID = 4242
const LIMIT_MS = 40
const PAST_THE_GRACE_MS = 60_000
const STARTED_AT_MS = 1_000
const PAST_THE_BUFFER = (1 << 28) + 1
const BUS_WAS_ASKED = 'the bus was asked for the witness tasks'
const ENDED_WELL: ProgramEnd = { exitCode: 0, signal: null, startError: null, runError: null }
const KILLED: ProgramEnd = { ...ENDED_WELL, exitCode: null, signal: 'SIGKILL' }

const NODE_WITHOUT_A_BUS = `
  const { WitnessNode } = await import(${JSON.stringify(pathToFileURL(WITNESS_ROOT).href)})
  const db = { prepare: () => { throw new Error(${JSON.stringify(BUS_WAS_ASKED)}) } }
  const node = new WitnessNode({ db, clock: () => new Date(0), session: 'mutations', mode: 'live', env: {}, silentMs: 1, trees: {}, shell: {} }, {})
`

interface HeldChild {
  run: ReturnType<typeof realTimedShell>
  signals: [number, string | number | undefined][]
  clock: { now: number }
  output: PassThrough
  errors: PassThrough
  exit: (end: ProgramEnd) => void
  close: (end: ProgramEnd) => void
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function heldEnd(): { promise: Promise<ProgramEnd>, resolve: (end: ProgramEnd) => void } {
  let settle: (end: ProgramEnd) => void = () => {}
  const promise = new Promise<ProgramEnd>((resolve) => {
    settle = resolve
  })
  return { promise, resolve: end => settle(end) }
}

function shellOverAHeldChild({ pid = PID, startedAt = 0 }: { pid?: number | null, startedAt?: number } = {}): HeldChild {
  const clock = { now: startedAt }
  const signals: HeldChild['signals'] = []
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  vi.spyOn(performance, 'now').mockImplementation(() => clock.now)
  vi.spyOn(process, 'kill').mockImplementation((target, signal) => {
    signals.push([target, signal])
    return true
  })
  const [exited, ended] = [heldEnd(), heldEnd()]
  const [output, errors] = [new PassThrough(), new PassThrough()]
  const programs: Programs = Object.assign(new InMemoryPrograms(), {
    start: () => ({ pid, input: null, output, errors, exited: exited.promise, ended: ended.promise }),
  })
  const close = (end: ProgramEnd): void => {
    exited.resolve(end)
    ended.resolve(end)
  }
  return { run: realTimedShell('pnpm test', '/tree', LIMIT_MS, undefined, programs), signals, clock, output, errors, exit: exited.resolve, close }
}

async function settled(): Promise<void> {
  await new Promise(resolve => setImmediate(resolve))
}

function saidBy(args: readonly string[], env: NodeJS.ProcessEnv = {}): string {
  const { stdout, stderr } = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', ...args], { cwd: REPO_ROOT, env: { ...process.env, ...env }, encoding: 'utf8', timeout: PROGRAM_LIMIT_MS })
  return `${stdout}${stderr}`
}

function saidByANodeWithoutABus(script: string): string {
  return saidBy(['--input-type=module', '--eval', `${NODE_WITHOUT_A_BUS}${script}`]).trim()
}

it('M5547b1d0f6da49b3c7fb7fe630f070e0fcd13143c867812d4a94bf6afd6d68ad', () => {
  const { signals } = shellOverAHeldChild()
  vi.advanceTimersByTime(PAST_THE_GRACE_MS)
  expect(signals).toEqual([[PID, 'SIGKILL']])
})

it('M6440573bc06dcb3ced57b29ecc4d2f6e4c757fe53e61054220bbd759aa9104b7', () => {
  const { signals } = shellOverAHeldChild({ pid: null })
  vi.advanceTimersByTime(PAST_THE_GRACE_MS)
  expect(signals).toEqual([])
})

it('M6bc90b679882c1a7f4112cc1b5214e9af7ece965a8b69aa96d89016e784f5be0', async () => {
  const child = shellOverAHeldChild()
  child.clock.now = PAST_THE_GRACE_MS
  vi.advanceTimersByTime(PAST_THE_GRACE_MS)
  expect(child.signals).toEqual([[PID, 'SIGKILL']])
  child.close(KILLED)
  expect(await child.run).toEqual({ status: null, output: '', signal: 'SIGKILL', timedOut: true })
})

it('Mbd3cd3563aebae253bf8492ff404c31d10ae3043f3f9835442159d42ebfc1738', async () => {
  const child = shellOverAHeldChild()
  for (const [stream, text] of [[child.output, 'é'], [child.errors, 'ß']] as const) {
    const bytes = Buffer.from(text)
    stream.write(bytes.subarray(0, 1))
    stream.write(bytes.subarray(1))
  }
  await settled()
  child.close(ENDED_WELL)
  expect((await child.run).output).toBe('éß')
})

it('M58ac085e7de88875ff07622f0deb2d62ed6b376fad12ba4eceab07ff0ec7b753', async () => {
  const child = shellOverAHeldChild()
  child.output.emit('data', 'x'.repeat(PAST_THE_BUFFER))
  expect(child.signals).toEqual([[PID, 'SIGKILL']])
  child.close(KILLED)
  expect(await child.run).toMatchObject({ status: null, timedOut: true })
})

it('M2f6e8dcb15217f3981dee8c713f5b5baa123de2a7e57d93d13f2044e29eb8455', async () => {
  const child = shellOverAHeldChild()
  child.exit(ENDED_WELL)
  await settled()
  vi.advanceTimersByTime(PAST_THE_GRACE_MS)
  expect(child.signals).toEqual([])
})

it('Maaaab0339243cc2abc72ec95c9df91329de28c75b0aff47b8271149b4fc73a10', async () => {
  const child = shellOverAHeldChild({ startedAt: STARTED_AT_MS })
  child.clock.now = STARTED_AT_MS + LIMIT_MS - 1
  child.close(KILLED)
  expect(await child.run).toMatchObject({ signal: 'SIGKILL', timedOut: false })
})

it('M98e1f9b2739b72f87bd19fa21c957940c7d5f6dc2bdf0d3f4f4f84c32c1a865b', async () => {
  const child = shellOverAHeldChild()
  child.close(ENDED_WELL)
  await child.run
  expect(vi.getTimerCount()).toBe(0)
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

it('Ma485d115af0804c3f56ff57093f3f80fb1619171c67250ba202f7b212fbf73db', () => {
  expect(saidBy([WITNESS_ROOT], { [STAMP_ENV]: '1' })).toMatch(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z \[bus:witness\] switched off/)
}, TEST_LIMIT_MS)
