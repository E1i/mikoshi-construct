/* eslint-disable test/prefer-lowercase-title -- card #3280 asks each title to be the id of its mutation */
import type { ProgramEnd, Programs } from '../../ports/child-process.js'
import { Buffer } from 'node:buffer'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { PassThrough } from 'node:stream'
import { afterEach, expect, it, vi } from 'vitest'
import { Rejection } from '../../core/events/stored-event.js'
import { BUS_DB_VARIABLE } from '../../core/layout/bus-path.js'
import { realTimedShell } from '../../nodes/witness/witness-executor.js'
import { SWITCH_FLAG } from '../../ports/bus-process-flags.js'
import { InMemoryPrograms } from '../../ports/child-process.js'
import { STAMP_ENV } from '../../supervisor/stamp.js'
import { busOnFakeStore } from '../bus/bus-fake.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const WITNESS_PROGRAM = ['--disable-warning=ExperimentalWarning', '--import', 'tsx', path.join(REPO_ROOT, 'scripts/nodes/witness/witness-root.ts')]
const PROGRAM_LIMIT_MS = 60_000
const TEST_LIMIT_MS = 90_000
const CARD = 3280
const MAIN = 'a'.repeat(40)
const NODE_IS_ON = 'takes the witness queue'
const TASK_TAKEN_AFTER_DETECTION = `no witness run: card #${CARD} declares no witness`
const PID = 4242
const LIMIT_MS = 40
const PAST_THE_GRACE_MS = 60_000
const STARTED_AT_MS = 1_000
const PAST_THE_BUFFER = (1 << 28) + 1
const ENDED_WELL: ProgramEnd = { exitCode: 0, signal: null, startError: null, runError: null }
const KILLED: ProgramEnd = { ...ENDED_WELL, exitCode: null, signal: 'SIGKILL' }

interface HeldChild {
  run: ReturnType<typeof realTimedShell>
  signals: [number, string | number | undefined][]
  clock: { now: number }
  output: PassThrough
  errors: PassThrough
  exit: (end: ProgramEnd) => void
  close: (end: ProgramEnd) => void
}

const roots: string[] = []

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function heldEnd(): { promise: Promise<ProgramEnd>, resolve: (end: ProgramEnd) => void } {
  let settle: (end: ProgramEnd) => void = () => {}
  const promise = new Promise<ProgramEnd>((resolve) => {
    settle = resolve
  })
  return { promise, resolve: end => settle(end) }
}

function heldChild({ pid = PID, startedAt = 0 }: { pid?: number | null, startedAt?: number } = {}): HeldChild {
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

function scratch(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'node-witness-3280-'))
  roots.push(root)
  return root
}

function programEnv(root: string): NodeJS.ProcessEnv {
  return { ...process.env, HOME: root, [BUS_DB_VARIABLE]: path.join(root, 'bus.db') }
}

function busWithATaskOfACardWithoutAWitness(root: string): void {
  const { openBus, queueTask } = busOnFakeStore(DatabaseSync, Rejection)
  const db = openBus(path.join(root, 'bus.db'))
  expect(queueTask(db, new Date().toISOString(), { queue: 'witness', cardId: CARD, head: MAIN })).toBe(true)
  db.close()
}

async function switchedOnNodeSaysUntil(line: string): Promise<string> {
  const root = scratch()
  busWithATaskOfACardWithoutAWitness(root)
  const program = spawn(process.execPath, [...WITNESS_PROGRAM, SWITCH_FLAG], { cwd: REPO_ROOT, env: programEnv(root), stdio: ['ignore', 'pipe', 'ignore'], timeout: PROGRAM_LIMIT_MS, killSignal: 'SIGKILL' })
  let said = ''
  program.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    said += chunk
    if (said.includes(line))
      program.kill('SIGKILL')
  })
  await once(program, 'close')
  return said
}

it('M5547b1d0f6da49b3c7fb7fe630f070e0fcd13143c867812d4a94bf6afd6d68ad', () => {
  const { signals } = heldChild()
  vi.advanceTimersByTime(PAST_THE_GRACE_MS)
  expect(signals).toEqual([[PID, 'SIGKILL']])
})

it('M6440573bc06dcb3ced57b29ecc4d2f6e4c757fe53e61054220bbd759aa9104b7', async () => {
  const child = heldChild({ pid: null })
  vi.advanceTimersByTime(PAST_THE_GRACE_MS)
  expect(child.signals).toEqual([])
  child.close(ENDED_WELL)
  expect(await child.run).toMatchObject({ status: 0, timedOut: false })
})

it('M6bc90b679882c1a7f4112cc1b5214e9af7ece965a8b69aa96d89016e784f5be0', async () => {
  const child = heldChild()
  child.clock.now = PAST_THE_GRACE_MS
  vi.advanceTimersByTime(PAST_THE_GRACE_MS)
  expect(child.signals).toEqual([[PID, 'SIGKILL']])
  child.close(KILLED)
  expect(await child.run).toEqual({ status: null, output: '', signal: 'SIGKILL', timedOut: true })
})

it('Mbd3cd3563aebae253bf8492ff404c31d10ae3043f3f9835442159d42ebfc1738', async () => {
  const child = heldChild()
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
  const child = heldChild()
  child.output.emit('data', 'x'.repeat(PAST_THE_BUFFER))
  expect(child.signals).toEqual([[PID, 'SIGKILL']])
  child.close(KILLED)
  expect(await child.run).toMatchObject({ status: null, timedOut: true })
})

it('M2f6e8dcb15217f3981dee8c713f5b5baa123de2a7e57d93d13f2044e29eb8455', async () => {
  const child = heldChild()
  child.exit(ENDED_WELL)
  await settled()
  vi.advanceTimersByTime(PAST_THE_GRACE_MS)
  expect(child.signals).toEqual([])
  child.close(ENDED_WELL)
  expect(await child.run).toMatchObject({ status: 0, timedOut: false })
})

it('Maaaab0339243cc2abc72ec95c9df91329de28c75b0aff47b8271149b4fc73a10', async () => {
  const child = heldChild({ startedAt: STARTED_AT_MS })
  child.clock.now = STARTED_AT_MS + LIMIT_MS - 1
  child.close(KILLED)
  expect(await child.run).toMatchObject({ signal: 'SIGKILL', timedOut: false })
})

it('M98e1f9b2739b72f87bd19fa21c957940c7d5f6dc2bdf0d3f4f4f84c32c1a865b', async () => {
  const child = heldChild()
  child.close(ENDED_WELL)
  await child.run
  expect(vi.getTimerCount()).toBe(0)
})

it('M3c027b202138a3647980b9061447e2ffa12e8b07f651d9932c8fd10afdbf7c3c', async () => {
  expect(await switchedOnNodeSaysUntil(NODE_IS_ON)).toContain(NODE_IS_ON)
}, TEST_LIMIT_MS)

it('M488e6c8c0824b939f2d6af8ca74d9c60f47d9b76fbaca2a4a02f3a1f835944f4', async () => {
  expect(await switchedOnNodeSaysUntil(TASK_TAKEN_AFTER_DETECTION)).toContain(TASK_TAKEN_AFTER_DETECTION)
}, TEST_LIMIT_MS)

it('Ma485d115af0804c3f56ff57093f3f80fb1619171c67250ba202f7b212fbf73db', () => {
  const { stdout } = spawnSync(process.execPath, WITNESS_PROGRAM, { cwd: REPO_ROOT, env: { ...programEnv(scratch()), [STAMP_ENV]: '1' }, encoding: 'utf8', timeout: PROGRAM_LIMIT_MS })
  expect(stdout).toMatch(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z \[bus:witness\] switched off/)
}, TEST_LIMIT_MS)
