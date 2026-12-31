import type { ClientAdapter, SessionSpec } from '../../ports/client/contract.js'
import type { TurnClient } from '../../ports/client/index.js'
import type { FenceSpec } from '../../ports/fence/fence-run.js'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MANIFEST_FILE, MANIFEST_VERSION } from '../../../src/manifest.js'
import { busDirOf } from '../../core/layout/bus-path.js'
import { modelPickOf } from '../../policy/model-policy.js'
import { policyOf, windowTurnPolicy } from '../../policy/role-contract.js'
import { WINDOW_RESUME_REFUSAL, windowCommand } from '../../ports/client/claude/adapter.js'
import { codexAdapter } from '../../ports/client/codex/adapter.js'
import { ClientPort, isVariableOfAnyClient, recordedClient } from '../../ports/client/index.js'
import { MACHINE_DIR_NAME_VARIABLE } from '../../ports/machine-limit-file.js'
import { machineTurnParts, turnEnv, turnInvocation } from '../../window/turn.js'
import { windowFence, windowFencePolicy } from '../../window/window-fence.js'
import { claudeClient } from './claude-client.js'
import { verifiedClient } from './described-clients.js'

const THREAD = '01a2c5d5-5f39-7ce3-b64a-3f0055c9a7d0'
const LOOP_ROOT = realpathSync(path.join(import.meta.dirname, '..', '..', 'window', 'loop-root.ts'))
const PROMPT = 'the core, the handoff and the reason'
const TURN_WORDS = ['exec', '--json', '--skip-git-repo-check', '--dangerously-bypass-approvals-and-sandbox', '--ignore-user-config', '-c', 'features.apps=false', '-c', 'features.remote_plugin=false', '-C']

let root = ''
let checkout = ''
let clientHome = ''

beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), 'window-turn-')))
  checkout = path.join(root, 'checkout')
  clientHome = path.join(root, 'codex-home')
  execFileSync('git', ['init', '-q', checkout])
  execFileSync('git', ['-C', checkout, 'config', 'user.name', 'Window'])
  execFileSync('git', ['-C', checkout, 'config', 'user.email', 'window@example.invalid'])
  const bin = path.join(root, 'bin')
  for (const folder of [bin, clientHome])
    mkdirSync(folder)
  writeFileSync(path.join(bin, codexAdapter.id), '#!/bin/sh\n')
  chmodSync(path.join(bin, codexAdapter.id), 0o755)
  for (const variable of Object.keys(process.env).filter(isVariableOfAnyClient))
    vi.stubEnv(variable, undefined)
  vi.stubEnv(MACHINE_DIR_NAME_VARIABLE, path.join(root, 'machine'))
  vi.stubEnv('HOME', path.join(root, 'home'))
  vi.stubEnv('CODEX_HOME', clientHome)
  vi.stubEnv('PATH', `${bin}${path.delimiter}${process.env.PATH}`)
})

afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(root, { recursive: true, force: true })
})

function portOver(client: ClientAdapter, model = 'auto'): ClientPort {
  return new ClientPort(claudeClient, () => ({ id: client.id, model }), [codexAdapter], () => client === codexAdapter || client === claudeClient ? [] : [{ id: client.id, client }])
}

function turnsOf(client: ClientAdapter, model?: string): ReturnType<ClientPort['windowTurnsIn']> {
  return portOver(client, model).windowTurnsIn(checkout, adapter => modelPickOf(adapter, 'window'))
}

function codexTurns(model?: string): TurnClient {
  const turns = turnsOf(codexAdapter, model)
  if ('kind' in turns)
    throw new Error(turns.reason)
  return turns
}

function places() {
  const home = path.join(root, 'home', '.construct')
  return { checkout, handoffDir: path.join(home, 'handoff'), busPath: path.join(home, 'bus.db'), cardTrees: [path.join(home, 'bus', 'worktrees')] }
}

function fenced(session: string | null, model?: string): { spec: FenceSpec, stdin: string | null } {
  const { args, stdin } = turnInvocation(codexTurns(model), { session, cwd: checkout, prompt: PROMPT }, windowFence(places(), { limitMs: 5000 }))
  return { spec: JSON.parse(args.at(-1)!) as FenceSpec, stdin }
}

describe('how a client serves the window', () => {
  it('claude keeps its interactive window command and gives no turn', () => {
    const window = portOver(claudeClient).windowCommandIn(checkout, adapter => modelPickOf(adapter, 'window'))
    expect(window).toEqual({ variable: 'MIKO_CLAUDE', command: windowCommand })
    expect(turnsOf(claudeClient)).toEqual({ kind: 'refused', reason: expect.stringContaining('keeps its interactive window') as string })
    const turn: SessionSpec = { kind: 'start', role: 'window', session: 's', cwd: checkout, prompt: PROMPT, addDirs: [], pick: { model: null }, policy: windowTurnPolicy() }
    expect(claudeClient.invocation(turn)).toEqual({ kind: 'refused', reason: expect.stringContaining('gives no window turn') as string })
  })

  it('a client with neither form is refused, and the cure names what is missing', () => {
    const neither = verifiedClient('described-opencode')
    const reason = expect.stringMatching(/opens no window.*neither an interactive window command nor a window turn; to open the window, run construct client --role window=claude$/) as string
    expect(portOver(neither).windowAdapterIn(checkout)).toEqual({ kind: 'refused', reason })
    expect(turnsOf(neither)).toEqual({ kind: 'refused', reason })
  })

  it('codex serves the window by turns it can resume, and the recorded client says so too', () => {
    expect(codexTurns()).toMatchObject({ adapter: { id: codexAdapter.id }, resumes: true })
    expect(portOver(codexAdapter).windowAdapterIn(checkout)).toBe(codexAdapter)
    expect(recordedClient(() => codexAdapter).atEachUse.windowTurns).toEqual({ resumes: true, subagents: false })
    expect(claudeClient.windowTurns).toBeUndefined()
  })
})

describe('a turn of Codex', () => {
  it('starts and resumes inside our fence, with no foreign server, and takes the prompt by stdin alone', () => {
    const start = fenced(null, 'some-model')
    expect(start.spec.args).toEqual([...TURN_WORDS, checkout, '-m', 'some-model', '-'])
    const resume = fenced(THREAD)
    expect(resume.spec.args).toEqual([...TURN_WORDS, checkout, 'resume', THREAD, '-'])
    for (const { spec, stdin } of [start, resume]) {
      expect(stdin).toBe(PROMPT)
      expect(JSON.stringify(spec)).not.toContain(PROMPT)
      expect(spec).toMatchObject({ limitMs: 5000, clientHome, policy: { tree: checkout, treeWritable: true } })
    }
  })

  it('does not start without the fence', () => {
    expect(() => turnInvocation(codexTurns(), { session: null, cwd: checkout, prompt: PROMPT })).toThrow('this start wraps it in no fence')
  })

  it('a server named in the user config refuses no turn, because that config is not loaded', () => {
    writeFileSync(path.join(clientHome, 'config.toml'), '[mcp_servers.planted]\ncommand = "x"\n')
    expect(fenced(null).spec.args).toContain('--ignore-user-config')
    expect(codexAdapter.invocation({ kind: 'start', role: 'launch', session: 's', cwd: checkout, prompt: PROMPT, addDirs: [], pick: { model: null }, policy: policyOf('launch') })).toEqual({ kind: 'refused', reason: expect.stringContaining('names an MCP server') as string })
  })

  it('resume is a right of the turn form alone', () => {
    expect(windowTurnPolicy()).toEqual({ ...policyOf('window'), form: 'turn', profile: 'sandboxed', resumable: true })
    expect(policyOf('window').resumable).toBe(false)
    expect(claudeClient.invocation({ kind: 'resume', role: 'window', session: THREAD, cwd: checkout, prompt: PROMPT, addDirs: [], pick: { model: null }, policy: policyOf('window') })).toEqual({ kind: 'refused', reason: WINDOW_RESUME_REFUSAL })
  })

  it('reads its stream with the adapter itself', () => {
    const stdoutPath = path.join(import.meta.dirname, 'fixtures', 'codex-write.jsonl')
    expect(machineTurnParts(codexTurns()).read({ cwd: checkout, stdoutPath, stderrPath: stdoutPath, exitCode: 0 })).toMatchObject({ clientSession: THREAD, end: 'completed' })
  })
})

describe('the loop of a client that serves the window by turns', () => {
  function loopEntry(args: string[] = []): { status: number | null, stderr: string } {
    const place = path.join(root, 'a-repository')
    const handoffDir = path.join(root, 'handoff')
    for (const folder of [place, handoffDir])
      mkdirSync(folder)
    writeFileSync(path.join(place, MANIFEST_FILE), JSON.stringify({ manifestVersion: MANIFEST_VERSION, client: { id: codexAdapter.id } }))
    writeFileSync(path.join(handoffDir, 'miko.md'), 'STATUS: CONTINUE\n')
    const env = { ...process.env, GIT_CONFIG_GLOBAL: path.join(root, 'no-git-config'), GIT_CONFIG_NOSYSTEM: '1', CONSTRUCT_BUS_DB: path.join(root, 'bus.db'), CONSTRUCT_HANDOFF_DIR: handoffDir }
    const { status, stderr } = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', import.meta.resolve('tsx'), LOOP_ROOT, ...args], { cwd: place, encoding: 'utf8', timeout: 25_000, env })
    return { status, stderr }
  }

  it('the loop entry starts a turn, and a start that is refused ends it with the reason', () => {
    const { status, stderr } = loopEntry()
    expect(stderr).toContain('the turn did not start: git names no user.name')
    expect(status).toBe(1)
  }, 30_000)

  it('the tab stays a window of the interactive form', () => {
    const { status, stderr } = loopEntry(['--tab'])
    expect(stderr).toContain('opens no interactive window')
    expect(status).toBe(1)
  }, 30_000)
})

describe('the fence of the window', () => {
  it('writes the checkout, the handoff folder, the bus and the card trees, and nothing else', () => {
    const given = places()
    const policy = windowFencePolicy(given, path.join(root, 'home'))
    expect([policy.tree, policy.treeWritable]).toEqual([checkout, true])
    expect(policy.writes).toEqual([given.handoffDir, busDirOf(given.busPath), given.busPath, ...['-wal', '-shm', '-journal'].map(suffix => `${given.busPath}${suffix}`), ...given.cardTrees])
    expect(policy.writes).not.toContain(path.dirname(given.busPath))
  })

  it('opens neither the keychain nor the folders of gh and git, and passes no token of gh', () => {
    const { reads, writes } = windowFencePolicy(places(), path.join(root, 'home'))
    expect([...reads, ...writes].filter(file => /Keychains|\.config\/(?:gh|git)|\.gitconfig/.test(file))).toEqual([])
    const invocation = { command: 'c', args: [], env: { CODEX_HOME: clientHome }, stdin: null }
    const env = turnEnv(codexTurns(), { GH_TOKEN: 'a-token', PATH: '/bin' }, invocation, { MARK: '1' })
    expect(env).toMatchObject({ PATH: '/bin', CODEX_HOME: clientHome, MARK: '1' })
    expect(env).not.toHaveProperty('GH_TOKEN')
  })
})
