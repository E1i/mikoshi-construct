import type { ClientAdapter, Invocation, Refusal, SessionSpec } from '../../ports/client/contract.js'
import type { SmokeStep } from '../../release/consumer-smoke.js'
import type { SessionEnd } from '../../release/smoke-transcript.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { specifiersIn } from '../../contract/module-graph/imports.js'
import { InMemoryPrograms } from '../../ports/child-process.js'
import { codexAdapter } from '../../ports/client/codex/adapter.js'
import * as smoke from '../../release/consumer-smoke.js'
import * as client from '../../release/smoke-client.js'
import * as transcriptReading from '../../release/smoke-transcript.js'

vi.mock('node:child_process', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:child_process')>()
  const refused = (): never => {
    throw new Error('a process was started by a test of parts in memory')
  }
  return { ...real, spawn: refused, spawnSync: refused, exec: refused, execSync: refused, execFile: refused, execFileSync: refused }
})

const RELEASE = path.resolve(import.meta.dirname, '../../release')
const LINE_LIMIT = 700
const PARTS = ['consumer-smoke.ts', 'smoke-transcript.ts', 'smoke-client.ts']
const ENDED: SessionEnd = { status: 0, signal: null, error: null, stdout: '', stderr: '' }
const STEP: SmokeStep = { role: 'review', capability: 'gh-read', command: 'gh repo view o/scratch --json name', hosts: ['api.github.com'] }

function sourceOf(part: string): string {
  return readFileSync(path.join(RELEASE, part), 'utf8')
}

function transcriptOf(...events: unknown[]): string {
  return events.map(event => JSON.stringify(event)).join('\n')
}

function answered(content: string, isError: boolean): string {
  return transcriptOf(
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'call-1', name: 'Bash', input: { command: STEP.command } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'call-1', content, is_error: isError }] } },
  )
}

describe('the smoke of a consumer is split by duty', () => {
  it('the consumer smoke and the parts split from it have at most 700 lines each', () => {
    for (const part of PARTS)
      expect(sourceOf(part).trimEnd().split('\n').length, part).toBeLessThanOrEqual(LINE_LIMIT)
  })

  it('the consumer smoke re-exports no moved name', () => {
    const moved = [...Object.keys(transcriptReading), ...Object.keys(client)]
    expect(moved).toEqual(expect.arrayContaining(['recordsOfTranscript', 'sessionReasonOf', 'sessionPrompt', 'smokeSessionSpec', 'AdapterRoleSession', 'secondClientStep']))
    expect(moved.filter(name => name in smoke)).toEqual([])
  })

  it('the reason a session ended is read from its transcript without running the smoke', () => {
    const said = transcriptOf({ type: 'result', result: 'all steps ran\nand more' })
    const denied = transcriptOf({ type: 'result', result: 'refused', permission_denials: [{ tool_name: 'Bash' }, { tool_name: 'Bash' }, { tool_name: 'Write' }] })

    expect(specifiersIn('smoke-transcript.ts', sourceOf('smoke-transcript.ts')).map(({ text }) => text)).toEqual(['./consumer-smoke.js'])
    expect(sourceOf('smoke-transcript.ts')).toMatch(/^import type \{[^}]*\} from '\.\/consumer-smoke\.js'$/m)
    expect(transcriptReading.sessionReasonOf({ ...ENDED, error: 'ENOENT' }, said)).toBe('the session did not start: ENOENT')
    expect(transcriptReading.sessionReasonOf({ ...ENDED, status: null, signal: 'SIGTERM' }, said)).toBe('the session was stopped by SIGTERM')
    expect(transcriptReading.sessionReasonOf(ENDED, denied)).toBe('the session was refused Bash, Write')
    expect(transcriptReading.sessionReasonOf(ENDED, said)).toBe('the session ended saying: all steps ran')
    expect(transcriptReading.sessionReasonOf({ ...ENDED, status: 1, stderr: 'no login' }, '')).toBe('the session exited 1: no login')
    expect(transcriptReading.sessionReasonOf({ ...ENDED, status: null, stdout: 'cut' }, '')).toBe('the session exited without a code: cut')
  })

  it('the record of a step is read from a transcript in memory', () => {
    const { recordsOfTranscript, READING_DEFECT, NEVER_RAN } = transcriptReading
    const outcome = (...args: [string, (string | null)?, boolean?]): unknown => recordsOfTranscript([STEP], ...args).map(({ exit, output }) => ({ exit, output }))

    expect(outcome(answered('{"name":"scratch"}', false))).toEqual([{ exit: 0, output: '{"name":"scratch"}' }])
    expect(outcome(answered('Exit code 127\nnot found', true))).toEqual([{ exit: 127, output: 'Exit code 127\nnot found' }])
    expect(outcome(answered('fatal: refused', false))).toEqual([{ exit: null, output: 'fatal: refused' }])
    expect(outcome('', 'why', true)).toEqual([{ exit: null, output: `${READING_DEFECT} — why` }])
    expect(outcome('', 'why', false)).toEqual([{ exit: null, output: `${NEVER_RAN} — why` }])
  })

  it('the prompt numbers the steps from one and names the session only when there is one', () => {
    const second: SmokeStep = { ...STEP, command: 'git status' }
    const unnamed = client.sessionPrompt([STEP, second])

    expect(unnamed.split('\n').slice(1)).toEqual([client.NO_DOMAINS_LINE, `1. ${STEP.command}`, '2. git status'])
    expect(unnamed).toMatch(/^Run each command below/)
    expect(client.sessionPrompt([STEP, second], 'run-1')).toBe(`Consumer smoke session run-1.\n${unnamed}`)
  })

  it('the hosts of the steps are sorted, and no host leaves the invocation as it was', () => {
    const invocation = { command: 'client-bin', args: ['do it'], env: {}, stdin: null }

    expect(client.sandboxHostsOf([{ ...STEP, hosts: ['b.test', 'a.test'] }, { ...STEP, hosts: ['b.test'] }])).toEqual(['a.test', 'b.test'])
    expect(client.withSandboxHosts(invocation, [])).toBe(invocation)
  })

  it('session settings that are not an object are refused by their text', () => {
    const invocation = { command: 'client-bin', args: ['--settings', '[]', 'do it'], env: {}, stdin: null }

    expect(() => client.withSandboxHosts(invocation, ['a.test'])).toThrow(new Error('the session settings are not an object: []'))
  })

  it('a session has twenty minutes', () => {
    const programs = new InMemoryPrograms(() => ({ exitCode: 0 }))
    client.spawnInvocation({ command: 'client-bin', args: [], env: {}, stdin: null }, [], '/tree', programs)

    expect(programs.calls).toHaveLength(1)
    expect(programs.calls[0]).toHaveProperty('options.timeoutMs', 1_200_000)
    expect(programs.calls[0]).toHaveProperty('options.input', '')
  })

  it('the second client is asked for a sandboxed run that writes nothing, and its refusal is named', () => {
    const asked: SessionSpec[] = []
    const answering = (answer: Invocation | Refusal): ClientAdapter => ({
      ...codexAdapter,
      invocation: (spec) => {
        asked.push(spec)
        return answer
      },
    })
    const treeOf = (role: string): string => `/trees/${role}`

    expect(client.secondClientStep(answering({ command: 'second', args: ['exec', 'two words'], env: {}, stdin: null }), treeOf)('answer')).toBe('second exec \'two words\'')
    expect(asked.map(({ role, cwd, policy }) => ({ role, cwd, policy }))).toEqual([{
      role: 'review',
      cwd: '/trees/answer',
      policy: { form: 'headless', profile: 'sandboxed', writesTree: false, gateCommands: [], writePaths: [], mcpOff: false, narrowedTools: false, userInstructions: true, resumable: false, secondClientProbe: false },
    }])
    expect(() => client.secondClientStep(answering({ kind: 'refused', reason: 'no login' }), treeOf)('review')).toThrow('the second client refused its first step: no login')
  })

  it('the first line and the git refusal are read trimmed, and their absence is named', () => {
    expect(transcriptReading.firstLine(' \n  x  \nnext')).toBe('x')
    expect(transcriptReading.firstLine('')).toBe('no output')
    expect(transcriptReading.gitRefusalOf('pushing\nfatal: refused  \ndone')).toBe('fatal: refused')
    expect(transcriptReading.gitRefusalOf('error: rejected')).toBe('error: rejected')
    expect(transcriptReading.gitRefusalOf('no fatal: at the start')).toBeNull()
  })

  it('a malformed event neither breaks the reading nor stands for the call or its result', () => {
    const use = { type: 'tool_use', id: 'call-1', name: 'Bash', input: { command: ` ${STEP.command} ` } }
    const decoys = [null, 'text', [], { ...use, type: 'text', id: 'other' }, { ...use, name: 'Read', id: 'other' }, { ...use, id: 1 }, { ...use, input: null }, { ...use, input: { command: 1 } }]
    const result = { type: 'tool_result', tool_use_id: 'call-1', content: [{ text: 'a' }, 'b', null, { text: 1 }, { text: 'c' }], is_error: false }
    const transcript = ['not json', transcriptOf(
      null,
      1,
      [],
      { message: null },
      { message: [] },
      { message: { content: 'text' } },
      { message: { content: [...decoys, use] } },
      { message: { content: [null, 'text', result, { ...result, type: 'other', content: 'decoy' }, { ...result, tool_use_id: 1, content: 'decoy' }] } },
    )].join('\n')

    expect(transcriptReading.recordsOfTranscript([{ ...STEP, command: `${STEP.command} ` }], transcript)).toEqual([{ ...STEP, command: `${STEP.command} `, exit: 0, output: 'a\n\n\n\nc' }])
    expect(transcriptReading.recordsOfTranscript([STEP], transcriptOf({ message: { content: [use] } }))).toEqual([{ ...STEP, exit: null, output: 'the session ran this command and recorded no result' }])
    expect(transcriptReading.recordsOfTranscript([STEP], transcriptOf({ message: { content: [use, { ...result, content: 7, is_error: true }] } }))).toEqual([{ ...STEP, exit: null, output: '' }])
  })

  it('a step without a call names the defect of the reading only when the session worked and left no event', () => {
    const outputOf = (...args: [string, (string | null)?, boolean?]): string[] => transcriptReading.recordsOfTranscript([STEP], ...args).map(({ output }) => output)

    expect(outputOf('')).toEqual([transcriptReading.NEVER_RAN])
    expect(outputOf('', null, true)).toEqual([transcriptReading.READING_DEFECT])
    expect(outputOf(transcriptOf({ type: 'system' }), null, true)).toEqual([transcriptReading.NEVER_RAN])
  })

  it('what a session said is its first result with text, then its errors, then its output', () => {
    const { sessionReasonOf } = transcriptReading

    expect(sessionReasonOf(ENDED, transcriptOf(null, { type: 'other', result: 'not this' }, { type: 'result', result: 7 }, { type: 'result', result: ' ' }, { type: 'result', result: 'x' }))).toBe('the session ended saying: x')
    expect(sessionReasonOf({ ...ENDED, stderr: ' \n', stdout: 'out' }, '')).toBe('the session ended saying: out')
    expect(sessionReasonOf(ENDED, transcriptOf({ type: 'result', result: 'done', permission_denials: [null, 'Bash', { tool_name: 1 }] }))).toBe('the session ended saying: done')
    expect(sessionReasonOf(ENDED, transcriptOf({ type: 'result', permission_denials: [{ tool_name: 'Write' }] }))).toBe('the session was refused Write')
  })
})
