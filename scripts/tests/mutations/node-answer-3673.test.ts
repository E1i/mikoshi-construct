/* eslint-disable test/prefer-lowercase-title -- card #3673 asks each title to be the id of its mutation */
import type { StreamBlock } from '../../nodes/answer/stream-edits.js'
import { existsSync, readFileSync } from 'node:fs'
import { beforeEach, expect, it, vi } from 'vitest'
import { proofsIn } from '../../nodes/answer/finding-proofs.js'
import { gateRunOutcome, readableLine, RoundTimer } from '../../nodes/answer/round-timer.js'

vi.mock('node:fs', { spy: true })

const PROOFS_FILE = '/proofs/s.1.proofs.json'
const FINDING = 'the finding'
const GATE = 'pnpm run quality'
const GATE_CALL = 'gate-call'
const GATE_SECONDS = 5
const NOT_A_TEXT = ['timed out']

function proofsWritten(content: unknown, present = true): ReturnType<typeof proofsIn> {
  vi.mocked(existsSync).mockReturnValue(present)
  vi.mocked(readFileSync).mockReturnValue(JSON.stringify(content))
  return proofsIn(PROOFS_FILE, [FINDING])
}

function timedRound(): { timer: RoundTimer, say: (type: string, ...blocks: StreamBlock[]) => void, wait: (seconds: number) => void } {
  let now = 0
  const timer = new RoundTimer(() => now, [GATE])
  return {
    timer,
    say: (type, ...blocks) => timer.line(JSON.stringify({ type, message: { content: blocks } })),
    wait: (seconds) => {
      now += seconds * 1000
    },
  }
}

function gateStarted(over: StreamBlock = {}): StreamBlock {
  return { type: 'tool_use', id: GATE_CALL, name: 'Bash', input: { command: GATE }, ...over }
}

function gateEnded(over: StreamBlock = {}): StreamBlock {
  return { type: 'tool_result', tool_use_id: GATE_CALL, is_error: false, content: 'done', ...over }
}

function gateSecondsAfter(...started: StreamBlock[]): number | null {
  const { timer, say, wait } = timedRound()
  say('assistant', ...started)
  wait(GATE_SECONDS)
  say('user', gateEnded())
  return timer.steps().gate
}

function decisionAfterAResultOfAnotherType(): ReturnType<RoundTimer['decision']>[] {
  const { timer, say, wait } = timedRound()
  say('assistant', gateStarted())
  wait(GATE_SECONDS)
  say('user', gateEnded({ type: 'web_search_tool_result' }))
  const before = timer.decision()
  say('user', gateEnded())
  return [before, timer.decision()]
}

beforeEach(() => {
  vi.mocked(existsSync).mockReset()
  vi.mocked(readFileSync).mockReset()
})

it('M81660b775c1137d864602c4fd848ba591d186f8f3e31f0c303dc2518091bf336', () => {
  expect(proofsWritten({ 1: 'the test' })).toEqual([{ finding: FINDING, proof: 'the test' }])
  expect(proofsWritten({ 1: 'the test' }, false)).toEqual([])
})

it('M44895bf810bdfd1caa145d91286a99ad9e8c45c77013e388e152f2f3d487ada8', () => {
  expect(proofsWritten(['zero', 'one'])).toEqual([])
})

it('Md2cd6642f598936171f732fca6c9d442d7cd8b2d58e0b6e558a4b148627316e5', () => {
  expect(proofsWritten(['zero', 'one'])).toEqual([])
  expect(proofsWritten('a bare text')).toEqual([])
})

it('Mdf97a0443a6cfd8ae519486f0a5cedc4a2384d8e5ebe1d269525b1542f625055', () => {
  expect(proofsWritten('a bare text')).toEqual([])
  expect(proofsWritten(['zero', 'one'])).toEqual([])
})

it('M85a629c25eb9fbb8e252451ebfe68da49f4f05775255e16c82e3c4733d8155d1', () => {
  const streamedCommand = (line: string) => line === 'own form' ? { id: GATE_CALL, command: GATE, ended: null } : null
  expect(JSON.parse(readableLine({ streamedCommand }, 'own form'))).toEqual({ type: 'assistant', message: { content: [gateStarted()] } })
  expect(readableLine({ streamedCommand }, 'another line')).toBe('another line')
})

it('M769d490ad0ecf7c468ea4c12d10ff959baaf7d8a2859c1c732e879502a587907', () => {
  expect(gateRunOutcome(true, [{ text: NOT_A_TEXT }])).toBe('red')
  expect(gateRunOutcome(true, [null, { text: 'timed out' }])).toBe('unrun')
})

it('M83bf366402b3543a69802606eb3df7a60f35d36b497131251a8a69f5dce84cde', () => {
  expect(gateRunOutcome(true, [null, { text: 'timed out' }])).toBe('unrun')
  expect(gateRunOutcome(true, [{ text: NOT_A_TEXT }])).toBe('red')
})

it('M9630295e14ae2e55271ad82c92d12d3487f3e9a0a863a1f0cc4542b8c51416ea', () => {
  expect(gateRunOutcome(true, [{ text: NOT_A_TEXT }])).toBe('red')
})

it('Mdbe2bb5c3be67b16a235507d0f0f20f1d7980133051cd6e3ff7d740084ed1f37', () => {
  const { timer, say, wait } = timedRound()
  timer.spawning()
  wait(1)
  expect(() => timer.line('a line that is not JSON')).not.toThrow()
  wait(1)
  say('system')
  expect(timer.steps().spawn).toBe(2)
})

it('M3a47d5235119bd896dcde41161ecbfa75376d26b47605f73d87a05c5249605ad', () => {
  expect(gateSecondsAfter({ type: 'text' }, gateStarted())).toBe(GATE_SECONDS)
})

it('M57c10a76d0a2542a6218d89837aa4f55f6203c951331ef64af5524a1691e3d5b', () => {
  expect(gateSecondsAfter({ type: 'tool_use', id: 'read-call', name: 'Read', input: { file_path: 'a.ts' } }, gateStarted())).toBe(GATE_SECONDS)
  expect(gateSecondsAfter(gateStarted({ type: 'server_tool_use' }))).toBeNull()
})

it('M7e8800226dda08fb7227d797462fa115de85e03a52e3d143d816b69df478bb1d', () => {
  expect(gateSecondsAfter(gateStarted({ type: 'server_tool_use' }))).toBeNull()
  expect(gateSecondsAfter({ type: 'tool_use', id: 'read-call', name: 'Read', input: { file_path: 'a.ts' } }, gateStarted())).toBe(GATE_SECONDS)
})

it('M1121436eebdf4eb28a0471c1250106d202247d71d711f7fa3a4ad0caf2fb1058', () => {
  expect(decisionAfterAResultOfAnotherType()).toEqual([null, 'green'])
})

it('M7f6e3d9b02e7093c63284c5a22a78c9bdc5b2d2e8c1462b21a142d597362a761', () => {
  expect(decisionAfterAResultOfAnotherType()).toEqual([null, 'green'])
})

it('M3a6b07538c23f0bb5c39f14f556a4ddf5c65b03b807dc7f2eb8f1091899b2f96', () => {
  const { timer, say, wait } = timedRound()
  say('assistant', gateStarted())
  wait(GATE_SECONDS)
  say('user', gateEnded())
  wait(GATE_SECONDS)
  say('user', gateEnded({ is_error: true }))
  expect(timer.steps().gate).toBe(GATE_SECONDS)
  expect(timer.decision()).toBe('green')
})
