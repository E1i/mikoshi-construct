import type { ClientAdapter, Invocation, Role, SessionSpec } from '../../ports/client/contract.js'
import type { FenceSpec } from '../../ports/fence/fence-run.js'
import type { IsolationFacts } from '../../ports/isolation.js'
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { policyOf, ROLE_CONTRACTS } from '../../policy/role-contract.js'
import { codexAdapter } from '../../ports/client/codex/adapter.js'
import { FENCE_MECHANISM, realIsolationReader, runtimeIsolation, wordsLiftingTheOwnSandbox } from '../../ports/isolation.js'
import { clientInvocation, FENCED_SESSION_LIMIT_MS } from '../../ports/session.js'
import { sessionFence, shiftFencePolicy } from '../../ports/shift-settings.js'
import { claudeClient } from '../client/claude-client.js'

const SANDBOX_OFF = '--dangerously-bypass-approvals-and-sandbox'
const PROMPT = `Explain ${SANDBOX_OFF}`

function facts(over: Partial<IsolationFacts> = {}): IsolationFacts {
  return { managed: null, flag: null, local: null, project: null, user: { sandbox: { enabled: true, allowUnsandboxedCommands: false } }, platform: 'darwin', sandboxExec: true, bwrap: true, socat: true, command: [], ...over }
}

describe('the reading of the second mechanism', () => {
  it('names our fence in the gaps on macOS with sandbox-exec, whatever the settings of another client say', () => {
    for (const each of [facts(), facts({ user: null }), facts({ command: [SANDBOX_OFF, '--settings'] })]) {
      const reading = runtimeIsolation(each, 'fence')
      expect(reading).toEqual({ level: 'partial', mechanism: 'construct-fence', gaps: [expect.stringContaining(FENCE_MECHANISM), expect.stringContaining('localhost')] })
    }
  })

  it('reads none with its reason where the fence has no backend', () => {
    expect(runtimeIsolation(facts({ platform: 'win32' }), 'fence')).toEqual({ level: 'none', why: expect.stringContaining('no backend on win32') })
    expect(runtimeIsolation(facts({ sandboxExec: false }), 'fence')).toEqual({ level: 'none', why: expect.stringContaining('sandbox-exec is missing') })
  })

  it('a client that confines itself reads what it read before', () => {
    const before = [
      { facts: facts(), reading: { level: 'full', mechanism: 'claude-code-sandbox', gaps: [] } },
      { facts: facts({ platform: 'linux', sandboxExec: false }), reading: { level: 'full', mechanism: 'claude-code-sandbox', gaps: [] } },
      { facts: facts({ user: null }), reading: { level: 'none', why: expect.stringContaining('sandbox.enabled is not true') } },
    ]
    for (const row of before) {
      expect(runtimeIsolation(row.facts)).toEqual(row.reading)
      expect(runtimeIsolation(row.facts, 'own')).toEqual(row.reading)
    }
  })

  it('the reader takes the answer of the adapter', () => {
    const reading = realIsolationReader({ PATH: '' }, tmpdir(), [], null, 'fence')()
    expect(reading.level === 'none' ? reading.why : reading.mechanism).toContain(FENCE_MECHANISM)
  })
})

describe('the confinement an adapter answers', () => {
  it('claude always confines itself, and codex only in the read-only review', () => {
    for (const role of Object.keys(ROLE_CONTRACTS) as Role[]) {
      expect(claudeClient.confinement(policyOf(role)), role).toBe('own')
      expect(codexAdapter.confinement(policyOf(role)), role).toBe(role === 'review' ? 'own' : 'fence')
    }
    expect(codexAdapter.confinement({ ...policyOf('review'), writePaths: ['/verdict.json'] })).toBe('fence')
  })
})

describe('the start of a client', () => {
  let root = ''
  let tree = ''
  let program = ''

  beforeEach(() => {
    root = realpathSync(mkdtempSync(path.join(tmpdir(), 'fence-isolation-')))
    tree = path.join(root, 'tree')
    program = path.join(root, 'bin', 'unconfined')
    mkdirSync(tree)
    mkdirSync(path.dirname(program))
    writeFileSync(program, '#!/bin/sh\n')
    chmodSync(program, 0o755)
    execFileSync('git', ['init', '-q', tree])
    execFileSync('git', ['-C', tree, 'config', 'user.name', 'Fence'])
    execFileSync('git', ['-C', tree, 'config', 'user.email', 'fence@example.invalid'])
  })

  afterEach(() => rmSync(root, { recursive: true, force: true }))

  function specOf(role: Role, over: Partial<SessionSpec> = {}): SessionSpec {
    return { kind: 'start', role, session: 's-1', cwd: tree, prompt: PROMPT, addDirs: [], pick: { model: null }, policy: policyOf(role), ...over }
  }

  function clientWith(confinement: 'own' | 'fence', over: Partial<Invocation> = {}): ClientAdapter {
    return { ...codexAdapter, id: 'unconfined', confinement: () => confinement, invocation: spec => ({ command: 'unconfined', args: [SANDBOX_OFF, spec.prompt], env: { MARK: '1' }, stdin: 'the input', fenceNeeds: { home: path.join(root, 'home'), hosts: ['api.example.com'] }, ...over }) }
  }

  function fenced(spec: SessionSpec, client = clientWith('fence'), start = {}): FenceSpec {
    const wrapped = clientInvocation(client, spec, { fence: sessionFence({ ...start, env: { PATH: path.dirname(program) } }) })
    expect(wrapped).toMatchObject({ command: process.execPath, env: { MARK: '1' }, stdin: 'the input' })
    return JSON.parse(wrapped.args.at(-1)!) as FenceSpec
  }

  it('a client with no confinement is refused by a start that wraps nothing, and wrapped by one that does', () => {
    expect(() => clientInvocation(clientWith('fence'), specOf('launch'))).toThrow('wraps it in no fence')
    expect(fenced(specOf('launch'))).toMatchObject({ command: program, args: [SANDBOX_OFF, PROMPT], clientHome: path.join(root, 'home'), identity: { name: 'Fence', email: 'fence@example.invalid' }, limitMs: FENCED_SESSION_LIMIT_MS })
  })

  it('a flag that switches the own sandbox off is legal only inside the fence, and a prompt that names it is no flag', () => {
    const fence = sessionFence({ env: { PATH: path.dirname(program) } })
    expect(() => clientInvocation(clientWith('own'), specOf('launch'), { fence })).toThrow(SANDBOX_OFF)
    expect(clientInvocation(clientWith('own', { args: [SANDBOX_OFF.slice(2), PROMPT] }), specOf('launch'), { fence }).command).toBe('unconfined')
    const lifting = ['--allow-dangerously-skip-permissions', '--yolo', 'bypassPermissions', 'danger-full-access', '--sandbox=danger-full-access', 'sandbox_mode="danger-full-access"', '-sdanger-full-access']
    expect(wordsLiftingTheOwnSandbox([...lifting, 'read-only', 'dontAsk', `about ${SANDBOX_OFF}`])).toEqual(lifting)
  })

  it('the fence takes the policy of the card tree, the hosts of the client and the directories of the session', () => {
    const question = path.join(root, 'question.json')
    const { policy } = fenced(specOf('answer', { addDirs: [root], policy: policyOf('answer', { files: { 'question-file': question } }) }))
    const ofTheTree = shiftFencePolicy(tree, [question])
    expect(policy).toMatchObject({ tree, treeWritable: true, writes: ofTheTree.writes, protectedPaths: ofTheTree.protectedPaths, localConnections: true })
    expect(policy.writes).toContain(question)
    expect(policy.reads).toEqual(expect.arrayContaining([...ofTheTree.reads, root]))
    expect(policy.hosts).toEqual([...ofTheTree.hosts, 'api.example.com'])
  })

  it('a role that writes no tree gets a tree it cannot write and only the files it is given', () => {
    const verdict = path.join(root, 'verdict.json')
    expect(fenced(specOf('review'), clientWith('fence'), { writes: [verdict], limitMs: 5 })).toMatchObject({ limitMs: 5, policy: { tree, treeWritable: false, writes: [verdict] } })
  })

  it('a client the fence cannot hold is not started: no home named, no program found, no git identity', () => {
    expect(() => fenced(specOf('launch'), clientWith('fence', { fenceNeeds: undefined }))).toThrow('names neither its home nor its hosts')
    expect(() => fenced(specOf('launch'), clientWith('fence', { command: 'absent-client' }))).toThrow('absent-client is not found on PATH')
    expect(() => fenced(specOf('launch'), clientWith('fence', { command: 'bin/unconfined' }))).toThrow('is not found on PATH')
    expect(() => fenced(specOf('launch', { cwd: path.join(root, 'no-tree') }))).toThrow('git names no user.name')
  })
})
