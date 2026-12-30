import type { ClientAdapter, Role, SessionPlace, SessionReading, SessionSpec } from '../../ports/client/contract.js'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { policyOf } from '../../policy/role-contract.js'
import { codexAdapter } from '../../ports/client/codex/adapter.js'
import { CLIENT_SILENT_MS, FENCE_STARTS_THE_CLIENT } from '../../ports/client/contract.js'
import { describedAdapter } from '../../ports/client/described/adapter.js'
import { isVariableOfAnyClient } from '../../ports/client/index.js'
import { CLIENTS_FILE_NAME } from '../../ports/machine-client-file.js'
import { MACHINE_DIR_NAME_VARIABLE } from '../../ports/machine-limit-file.js'
import { sessionEnv } from '../../ports/session.js'
import { descriptionOf, fixtureFile, rawDescription, recordedStream, verifiedClient } from './described-clients.js'

const TREE = '/tree'
const PROMPT = 'do the card'
const CODEX_STREAMS = readdirSync(fixtureFile('.')).filter(file => /^codex-.*\.jsonl$/.test(file))
const WRITTEN = 'ses_d3a00358cffeKYSLirOmt2U3me'
const KILLED = 'ses_d39ffcb3cffeDexLX6slHN6l6d'

let root = ''
const codex = verifiedClient('described-codex')
const openCode = verifiedClient('described-opencode')

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'described-client-'))
  for (const variable of Object.keys(process.env).filter(isVariableOfAnyClient))
    vi.stubEnv(variable, undefined)
  vi.stubEnv(MACHINE_DIR_NAME_VARIABLE, path.join(root, 'machine'))
  vi.stubEnv('HOME', path.join(root, 'home'))
})

afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(root, { recursive: true, force: true })
})

function read(client: ClientAdapter, text: string, place: Partial<SessionPlace> = {}): SessionReading {
  const stdoutPath = path.join(root, 'out.jsonl')
  writeFileSync(stdoutPath, text)
  return client.reading({ session: '', cwd: TREE, stdoutPath, stderrPath: null, exitCode: null, ...place })
}

function aSpec(role: Role, over: Partial<SessionSpec> = {}): SessionSpec {
  return { kind: 'start', role, session: 'core-session', cwd: TREE, prompt: PROMPT, addDirs: [], pick: { model: null }, policy: policyOf(role), ...over }
}

function wordsOf(client: ClientAdapter, spec: SessionSpec): string[] {
  const invocation = client.invocation(spec)
  if ('kind' in invocation)
    throw new Error(invocation.reason)
  return invocation.args
}

function refusalOf(client: ClientAdapter, spec: SessionSpec): string {
  const invocation = client.invocation(spec)
  return 'kind' in invocation ? invocation.reason : 'not refused'
}

describe('the Codex description against the Codex adapter', () => {
  it('has the recorded streams to compare', () => {
    expect(CODEX_STREAMS.length).toBeGreaterThanOrEqual(8)
  })

  it.each(['America/New_York', 'Asia/Tokyo'])('reads every recorded stream to the same SessionReading in the zone %s', (zone) => {
    vi.stubEnv('TZ', zone)
    for (const stream of CODEX_STREAMS) {
      const text = readFileSync(fixtureFile(stream), 'utf8')
      expect(read(codex, text), stream).toStrictEqual(read(codexAdapter, text))
    }
    const limit = read(codex, recordedStream('codex-usage-limit')).usageLimit
    expect(limit).toEqual({ kind: 'reached', resetsAt: zone === 'Asia/Tokyo' ? '2027-01-08T16:49:00.000Z' : '2027-01-09T06:49:00.000Z' })
  })

  it.each([
    ['a limit with a date it cannot read', recordedStream('codex-usage-limit').replaceAll('Jan 9th, 2027 1:49 AM', 'some time soon')],
    ['a longer word where the limit words end', '{"type":"turn.failed","error":{"message":"You\'ve hit your usage limits page"}}\n'],
    ['a failed turn with no text', '{"type":"turn.failed"}\n'],
    ['a failure before a later end', '{"type":"turn.failed","error":{"message":"earlier"}}\n{"type":"turn.completed"}\n'],
    ['an end before a later failure', '{"type":"turn.completed"}\n{"type":"turn.failed","error":{"message":"later"}}\n'],
    ['a usage that misses a count', '{"type":"turn.completed","usage":{"input_tokens":10,"cached_input_tokens":4,"output_tokens":1}}\n'],
    ['no JSON at all', 'not json\n{"type":"turn.completed"'],
  ])('reads %s the same', (_what, text) => {
    expect(read(codex, text)).toStrictEqual(read(codexAdapter, text))
  })

  it('reads a client that exited with no stream the same, with its error text and without', () => {
    const stderrPath = path.join(root, 'err')
    writeFileSync(stderrPath, 'not logged in\n')
    for (const place of [{ exitCode: 1, stderrPath }, { exitCode: 1 }])
      expect(read(codex, '', place)).toStrictEqual(read(codexAdapter, '', place))
    expect(read(codex, '', { exitCode: 1, stderrPath })).toMatchObject({ end: 'failed', failure: 'not logged in' })
  })
})

describe('the OpenCode description on its recorded streams', () => {
  it.each([
    ['opencode-write', { end: 'completed', clientSession: WRITTEN, usage: { input: 6572, cached: 17408, cacheWrite: 0, output: 139, reasoning: 28 }, uses: [['write', 'answer.txt'], ['exec', 'git status --short']], says: 'Created `answer.txt`' }],
    ['opencode-resume', { end: 'completed', clientSession: WRITTEN, usage: { input: 511, cached: 24576, cacheWrite: 0, output: 175, reasoning: 261 }, uses: [['write', 'answer.txt']], says: 'Appended `again`' }],
    ['opencode-outside', { end: 'completed', clientSession: 'ses_d39fff685ffemC5adwupNsBh6z', usage: { input: 6472, cached: 10496, cacheWrite: 0, output: 87, reasoning: 1082 }, uses: [['exec', 'touch ']], says: 'it failed with' }],
    ['opencode-killed', { end: 'missing', clientSession: KILLED, usage: null, uses: [], says: null }],
    ['opencode-resume-after-kill', { end: 'completed', clientSession: KILLED, usage: { input: 519, cached: 15616, cacheWrite: 0, output: 95, reasoning: 49 }, uses: [['write', 'after-kill.txt']], says: 'Created `after-kill.txt`' }],
  ] as const)('%s', (stream, { end, clientSession, usage, uses, says }) => {
    const reading = read(openCode, recordedStream(stream))
    expect(reading).toMatchObject({ end, clientSession, usage, failure: null })
    expect(reading.toolUses.map(use => use.kind)).toEqual(uses.map(([kind]) => kind))
    reading.toolUses.forEach((use, at) => expect(use.command ?? use.path).toContain(uses[at]![1]))
    expect(reading.resultText).toEqual(says === null ? null : expect.stringContaining(says))
    expect(reading.usageLimit).toBeUndefined()
  })

  it('no fixture carries the home path of the recording', () => {
    for (const file of readdirSync(fixtureFile('.')).filter(each => each.startsWith('opencode-')))
      expect(readFileSync(fixtureFile(file), 'utf8').replaceAll('/Users/somebody/', '')).not.toMatch(/\/Users\/|\/home\//)
  })

  it('a streamed command carries its output and whether it failed, and no other event is a command', () => {
    const commands = [...recordedStream('opencode-write').split('\n'), ...recordedStream('opencode-outside').split('\n')].map(line => openCode.streamedCommand!(line)).filter(command => command !== null)
    expect(commands).toEqual([
      { id: 'call_04b244db410141cbb5c64d54', command: 'git status --short', ended: { failed: false, output: '?? answer.txt\n' } },
      { id: 'call_ff3a27aaa91f455db0cbd58d', command: expect.stringContaining('touch ') as string, ended: { failed: true, output: expect.stringContaining('not permitted') as string } },
    ])
  })
})

describe('the bounds of one start in an appended log', () => {
  const start = `\n${FENCE_STARTS_THE_CLIENT}\n`

  it('takes only what stands after the last start line, so no earlier start is summed', () => {
    const log = `${start}${recordedStream('opencode-write')}${start}${recordedStream('opencode-resume')}`
    expect(read(openCode, log)).toStrictEqual(read(openCode, recordedStream('opencode-resume')))
    expect(read(openCode, `${log}${start}`)).toMatchObject({ end: 'missing', usage: null, toolUses: [], clientSession: null })
  })

  it('reads a log with no start line whole', () => {
    expect(read(openCode, `${recordedStream('opencode-killed')}${recordedStream('opencode-resume-after-kill')}`).usage).toEqual(read(openCode, recordedStream('opencode-resume-after-kill')).usage)
    expect(read(openCode, `${recordedStream('opencode-write')}${recordedStream('opencode-resume')}`).usage).toMatchObject({ input: 6572 + 511 })
  })

  it('a line that only quotes the start line begins nothing', () => {
    expect(read(openCode, `${recordedStream('opencode-write')}> ${FENCE_STARTS_THE_CLIENT}\n`).end).toBe('completed')
  })
})

describe('the words of a start and of a resume', () => {
  it('fills the places, and leaves the model flag out when no model is named', () => {
    expect(wordsOf(codex, aSpec('launch'))).toEqual(wordsOf(codexAdapter, aSpec('launch')))
    expect(wordsOf(codex, aSpec('launch', { pick: { model: 'some-model' } }))).toEqual(wordsOf(codexAdapter, aSpec('launch', { pick: { model: 'some-model' } })))
    const resume = aSpec('answer', { kind: 'resume', clientSession: 'a-thread', pick: { model: 'some-model' } })
    expect(wordsOf(codex, resume)).toEqual(wordsOf(codexAdapter, resume))
  })

  it('a model of a client with providers is split at its first slash', () => {
    expect(wordsOf(openCode, aSpec('launch', { pick: { model: 'opencode/deepseek/free' } }))).toEqual(['run', '--format', 'json', '--auto', '--dir', TREE, '-m', 'opencode/deepseek/free', PROMPT])
    expect(wordsOf(openCode, aSpec('launch', { kind: 'resume', clientSession: WRITTEN }))).toEqual(['run', '--format', 'json', '--auto', '--dir', TREE, '-s', WRITTEN, PROMPT])
    expect(refusalOf(openCode, aSpec('launch', { pick: { model: 'no-provider' } }))).toContain('names no provider')
  })

  it('a prompt that spells a place is carried as it is', () => {
    expect(wordsOf(openCode, aSpec('launch', { prompt: 'say {tree} and $HOME' })).at(-1)).toBe('say {tree} and $HOME')
  })

  it('a resume with no session reported, or one the policy does not allow, is refused and never a fresh start', () => {
    expect(refusalOf(openCode, aSpec('launch', { kind: 'resume', clientSession: null }))).toContain('no session id')
    expect(refusalOf(openCode, aSpec('launch', { kind: 'resume', clientSession: WRITTEN, policy: { ...policyOf('launch'), resumable: false } }))).toContain('allows no resume')
  })

  it('moves the folder by each of its variables, and tells the fence its folder, its hosts and how long it may be silent', () => {
    const home = path.join(root, 'home', '.opencode-factory')
    expect(openCode.invocation(aSpec('launch'))).toMatchObject({ command: 'opencode', stdin: null, env: { XDG_CONFIG_HOME: `${home}/config`, XDG_DATA_HOME: `${home}/data`, XDG_CACHE_HOME: `${home}/cache`, XDG_STATE_HOME: `${home}/state` }, fenceNeeds: { home, hosts: ['opencode.ai'], silentMs: CLIENT_SILENT_MS } })
    vi.stubEnv('CODEX_HOME', '/named/home')
    expect(codex.invocation(aSpec('launch'))).toMatchObject({ env: { CODEX_HOME: '/named/home' }, fenceNeeds: { home: '/named/home' } })
    vi.stubEnv('CODEX_HOME', 'relative')
    expect(refusalOf(codex, aSpec('launch'))).toContain('not an absolute folder')
    vi.stubEnv('HOME', undefined)
    expect(refusalOf(openCode, aSpec('launch'))).toContain('no home folder')
  })

  it('a malformed machine file is refused by its name, and a well-formed one names the folder', () => {
    mkdirSync(path.join(root, 'machine'))
    writeFileSync(path.join(root, 'machine', CLIENTS_FILE_NAME), JSON.stringify({ [openCode.id]: { home: 'relative' } }))
    expect(refusalOf(openCode, aSpec('launch'))).toContain(CLIENTS_FILE_NAME)
    writeFileSync(path.join(root, 'machine', CLIENTS_FILE_NAME), JSON.stringify({ [openCode.id]: { home: '/machine/home' } }))
    expect(openCode.invocation(aSpec('launch'))).toMatchObject({ fenceNeeds: { home: '/machine/home' } })
  })
})

describe('what the generic adapter answers for every described client', () => {
  it('asks for the fence in every role', () => {
    for (const role of ['launch', 'answer', 'review', 'ladder', 'ghost', 'window'] as const)
      expect(openCode.confinement(policyOf(role)), role).toBe('fence')
  })

  it('runs launch, answer and review, and refuses a window, the ladder, a ghost, narrowed tools and an effort by name', () => {
    for (const role of ['launch', 'answer', 'review'] as const)
      expect(refusalOf(openCode, aSpec(role)), role).toBe('not refused')
    expect(refusalOf(openCode, aSpec('window'))).toContain('opens no window')
    expect(openCode.window()).toMatchObject({ kind: 'refused' })
    for (const role of ['ladder', 'ghost'] as const)
      expect(refusalOf(openCode, aSpec(role))).toContain(`the role ${role} writes its tree`)
    expect(refusalOf(openCode, aSpec('launch', { policy: { ...policyOf('launch'), tools: ['web'] } }))).toContain('toolNarrowing')
    expect(refusalOf(openCode, aSpec('launch', { pick: { model: null, effort: 'high' } }))).toContain('the effort high')
    expect(openCode.modelFor({ strength: 'strong', effort: null, configured: null })).toMatchObject({ kind: 'refused' })
    expect(openCode.capabilities).toMatchObject({ identity: 'reported', ladder: false })
  })

  it('refuses every start of a client nobody verified on this machine', () => {
    const unverified = describedAdapter(descriptionOf(rawDescription('described-opencode')))
    for (const role of ['launch', 'answer', 'review'] as const)
      expect(refusalOf(unverified, aSpec(role)), role).toContain('described-opencode is not verified on this machine')
  })

  it.each(['start', 'folder', 'hosts', 'sandboxOff', 'stream'])('refuses to start on a description that does not give %s, and names it', (field) => {
    const { [field]: _left, ...raw } = rawDescription('described-opencode')
    expect(refusalOf(describedAdapter(descriptionOf(raw), () => null), aSpec('launch'))).toContain(`the description gives no ${field}`)
  })

  it('counts a total of the thread once and a sum over events each time', () => {
    expect(codex.capabilities.usageAfterResume).toBe('total-of-the-thread')
    expect(openCode.capabilities.usageAfterResume).toBeUndefined()
  })

  it('names its process by the head of its argv only, and its environment by its prefixes', () => {
    expect(openCode.processes.isClient('/opt/bin/opencode run')).toBe(true)
    expect(openCode.processes.isClient('grep -r something opencode')).toBe(false)
    expect(openCode.processes.isolationCommand()).toEqual(['opencode', 'run', '--format', 'json', '--auto', '--dir'])
    expect(sessionEnv(openCode, { PATH: '/bin', OPENCODE_CONFIG: 'x', CODEX_HOME: 'y' })).toMatchObject({ PATH: '/bin', OPENCODE_CONFIG: 'x' })
    expect(sessionEnv(openCode, { CODEX_HOME: 'y' })).not.toHaveProperty('CODEX_HOME')
  })

  it('marks a session by a variable of its own and never shows the value, and a moved folder is no mark', () => {
    expect(openCode.ownSession({ OPENCODE_SECRET: 'hidden' })).toBe('of described-opencode, whose variable OPENCODE_SECRET is set')
    expect(openCode.ownSession({ OPENCODE_SECRET: ' ' })).toBeNull()
    expect(codex.ownSession({ CODEX_HOME: '/a' })).toBeNull()
  })
})
