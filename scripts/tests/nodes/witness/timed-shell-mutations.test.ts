/* eslint-disable test/prefer-lowercase-title -- card #3205 asks each title to start with the id of its mutation */
import type { ProgramEnd, Programs } from '../../../ports/child-process.js'
import { Buffer } from 'node:buffer'
import process from 'node:process'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { realTimedShell } from '../../../nodes/witness/witness-executor.js'
import { InMemoryPrograms } from '../../../ports/child-process.js'

const PID = 4242
const LIMIT_MS = 40
const PAST_THE_GRACE_MS = 60_000
const STARTED_AT_MS = 1_000
const PAST_THE_BUFFER = (1 << 28) + 1
const ENDED_WELL: ProgramEnd = { exitCode: 0, signal: null, startError: null, runError: null }
const KILLED: ProgramEnd = { ...ENDED_WELL, exitCode: null, signal: 'SIGKILL' }
const STILL_RUNNING = 'still running'

interface HeldChild {
  programs: Programs
  output: PassThrough
  errors: PassThrough
  exit: (end: ProgramEnd) => void
  close: (end: ProgramEnd) => void
}

const signals: [number, string | number | undefined][] = []
let nowMs = 0

function heldEnd(): { promise: Promise<ProgramEnd>, resolve: (end: ProgramEnd) => void } {
  let settle: (end: ProgramEnd) => void = () => {}
  const promise = new Promise<ProgramEnd>((resolve) => {
    settle = resolve
  })
  return { promise, resolve: end => settle(end) }
}

function heldChild(pid: number | null = PID): HeldChild {
  const [exited, ended] = [heldEnd(), heldEnd()]
  const [output, errors] = [new PassThrough(), new PassThrough()]
  const programs: Programs = Object.assign(new InMemoryPrograms(), {
    start: () => ({ pid, input: null, output, errors, exited: exited.promise, ended: ended.promise }),
  })
  const close = (end: ProgramEnd): void => {
    exited.resolve(end)
    ended.resolve(end)
  }
  return { programs, output, errors, exit: exited.resolve, close }
}

function shellOver(child: HeldChild): ReturnType<typeof realTimedShell> {
  return realTimedShell('pnpm test', '/tree', LIMIT_MS, undefined, child.programs)
}

function diesOfASignal(child: HeldChild): void {
  vi.mocked(process.kill).mockImplementation((target, signal) => {
    signals.push([target, signal])
    child.close(KILLED)
    return true
  })
}

async function settled(): Promise<typeof STILL_RUNNING> {
  await new Promise(resolve => setImmediate(resolve))
  return STILL_RUNNING
}

beforeEach(() => {
  nowMs = 0
  signals.length = 0
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  vi.spyOn(performance, 'now').mockImplementation(() => nowMs)
  vi.spyOn(process, 'kill').mockImplementation((target, signal) => {
    signals.push([target, signal])
    return true
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('the timed shell of a witness command', () => {
  it('M16: a child still running past its limit and the grace is killed', () => {
    void shellOver(heldChild())
    vi.advanceTimersByTime(PAST_THE_GRACE_MS)
    expect(signals).toEqual([[PID, 'SIGKILL']])
  })

  it('M17: a program that never got a pid is sent no signal when the limit passes', async () => {
    const child = heldChild(null)
    const run = shellOver(child)
    vi.advanceTimersByTime(PAST_THE_GRACE_MS)
    expect(signals).toEqual([])
    child.close(ENDED_WELL)
    expect(await run).toMatchObject({ status: 0, timedOut: false })
  })

  it('M18: a child that ends only of a signal ends as timed out once the limit and the grace pass', async () => {
    const child = heldChild()
    diesOfASignal(child)
    const run = shellOver(child)
    nowMs = PAST_THE_GRACE_MS
    vi.advanceTimersByTime(PAST_THE_GRACE_MS)
    expect(await Promise.race([run, settled()])).toEqual({ status: null, output: '', signal: 'SIGKILL', timedOut: true })
  })

  it('M19: a character cut between two chunks is read whole from both streams', async () => {
    const child = heldChild()
    const run = shellOver(child)
    for (const [stream, text] of [[child.output, 'é'], [child.errors, 'ß']] as const) {
      const bytes = Buffer.from(text)
      stream.write(bytes.subarray(0, 1))
      stream.write(bytes.subarray(1))
    }
    await settled()
    child.close(ENDED_WELL)
    expect((await run).output).toBe('éß')
  })

  it('M20: a child whose output passes the buffer is killed before its limit', async () => {
    const child = heldChild()
    diesOfASignal(child)
    const run = shellOver(child)
    child.output.emit('data', 'x'.repeat(PAST_THE_BUFFER))
    expect(signals).toEqual([[PID, 'SIGKILL']])
    expect(await run).toMatchObject({ status: null, timedOut: true })
  })

  it('M21: a child that exited is sent no signal while its streams stay open past the limit', async () => {
    const child = heldChild()
    const run = shellOver(child)
    child.exit(ENDED_WELL)
    await settled()
    vi.advanceTimersByTime(PAST_THE_GRACE_MS)
    expect(signals).toEqual([])
    child.close(ENDED_WELL)
    expect(await run).toMatchObject({ status: 0, timedOut: false })
  })

  it('M22: a child the host killed before its limit is not timed out, however late on the clock it started', async () => {
    nowMs = STARTED_AT_MS
    const child = heldChild()
    const run = shellOver(child)
    nowMs = STARTED_AT_MS + LIMIT_MS - 1
    child.close(KILLED)
    expect(await run).toMatchObject({ signal: 'SIGKILL', timedOut: false })
  })

  it('M23: a child that ended leaves no timer to hold the process', async () => {
    const child = heldChild()
    const run = shellOver(child)
    child.close(ENDED_WELL)
    await run
    expect(vi.getTimerCount()).toBe(0)
  })
})
