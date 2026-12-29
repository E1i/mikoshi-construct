import type { ModelPick, SessionSpec } from '../../ports/client/contract.js'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { policyOf } from '../../policy/role-contract.js'
import { clientHome } from '../../ports/client/claude/transcript.js'
import { NO_TRANSCRIPT } from '../../ports/client/contract.js'
import { OsProcessTable } from '../../ports/process-table.js'
import { claudeClient } from './claude-client.js'

const claudeAdapter = claudeClient

const lsof = vi.hoisted(() => ({ run: (): string => '' }))

vi.mock('node:child_process', async importOriginal => ({
  ...await importOriginal<typeof import('node:child_process')>(),
  execFileSync: () => lsof.run(),
}))

const SESSION = '11111111-2222-3333-4444-555555555555'
const CONTRACT = path.join(import.meta.dirname, '..', '..', 'ports', 'client', 'contract.ts')
const CLIENT_NAMES_THE_CONTRACT_NEVER_SAYS = /claude|codex|cursor|lsof|anthropic/i
const LSOF_FOUND_NONE = 1
const LSOF_REFUSED = 2

const roots: string[] = []

beforeEach(() => {
  lsof.run = () => ''
})

afterEach(() => {
  vi.unstubAllEnvs()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function aRoot(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'client-guarantees-'))
  roots.push(root)
  return root
}

function failedWith(status: number, stdout: string): () => never {
  return () => {
    throw Object.assign(new Error(`lsof exited ${status}`), { status, stdout })
  }
}

function specWith(pick: SessionSpec['pick']): SessionSpec {
  return { kind: 'start', role: 'review', session: SESSION, cwd: '/tree', prompt: 'the prompt', addDirs: [], pick, policy: policyOf('review') }
}

function argvOf(pick: SessionSpec['pick']): string[] {
  const invocation = claudeAdapter.invocation(specWith(pick))
  if ('reason' in invocation)
    throw new Error(invocation.reason)
  return invocation.args
}

function stubHomeHolding(lines: string[], project = 'a-project-of-another-tree'): void {
  vi.stubEnv('HOME', aRoot())
  const holder = path.join(clientHome({}), 'projects', project)
  mkdirSync(holder, { recursive: true })
  writeFileSync(path.join(holder, `${SESSION}.jsonl`), `${lines.join('\n')}\n`)
}

function assistantWith(input: number, tool: string): string {
  return JSON.stringify({ type: 'assistant', message: { role: 'assistant', usage: { input_tokens: input, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }, content: [{ type: 'tool_use', name: tool, input: {} }] } })
}

describe('the guarantees of the client', () => {
  it('claude declares every guarantee', () => {
    expect(claudeAdapter.capabilities.guarantees).toEqual({ allowlist: true, writeConfinement: true, mcpOff: true, toolNarrowing: true, guardFailsClosed: true })
  })

  it('the contract names no client', () => {
    expect(readFileSync(CONTRACT, 'utf8')).not.toMatch(CLIENT_NAMES_THE_CONTRACT_NEVER_SAYS)
  })
})

describe('the pick of the client', () => {
  it('leaves the argv as it was with no effort asked, with or without a model', () => {
    const named = claudeAdapter.modelFor({ strength: 'client-default', effort: null, configured: { name: 'opus', from: 'client-record' } }) as ModelPick
    expect(argvOf(named)).toEqual(argvOf({ model: 'opus' }))
    expect(argvOf({ model: null, effort: null })).toEqual(argvOf({ model: null }))
    expect(argvOf(named)).not.toContain('--effort')
  })

  it('carries an asked effort to the effort flag of the client', () => {
    const asked = claudeAdapter.modelFor({ strength: 'client-default', effort: 'max', configured: null }) as ModelPick
    const argv = argvOf(asked)
    expect(argv[argv.indexOf('--effort') + 1]).toBe('max')
    expect(argv.filter(word => word !== '--effort' && word !== 'max')).toEqual(argvOf({ model: null }))
  })

  it('offers a list, never the null of a client without one', () => {
    expect(claudeAdapter.models()).not.toBeNull()
  })
})

describe('the measure of a session place', () => {
  const UNFOUND = { startContext: { unmeasured: NO_TRANSCRIPT }, readBeforeEdit: { unmeasured: NO_TRANSCRIPT } }

  it('reads the session by its place from the client home, whichever project holds it', () => {
    stubHomeHolding([assistantWith(100, 'Read'), assistantWith(140, 'Edit')])
    expect(claudeAdapter.measure({ session: SESSION, cwd: '/tree', env: process.env })).toMatchObject({ startContext: 100, readBeforeEdit: 40 })
  })

  it('names a session the client home does not hold as unmeasured', () => {
    stubHomeHolding([assistantWith(100, 'Read')])
    expect(claudeAdapter.measure({ session: 'another-session', cwd: '/tree', env: process.env })).toMatchObject(UNFOUND)
    vi.stubEnv('HOME', path.join(aRoot(), 'no-such-home'))
    expect(claudeAdapter.measure({ session: SESSION, cwd: '/tree', env: process.env })).toMatchObject(UNFOUND)
  })
})

describe('the client cwds of the process table', () => {
  it('returns the parsed directories, one per process, and no raw listing', () => {
    lsof.run = () => 'p101\nfcwd\nn/trees/1\np102\nfcwd\nn/trees/two words\n'
    expect(new OsProcessTable(claudeClient.processes).clientCwds()).toEqual({ kind: 'listed', cwds: ['/trees/1', '/trees/two words'] })
  })

  it('an empty search is an empty list, and a search that found none keeps what it printed', () => {
    expect(new OsProcessTable(claudeClient.processes).clientCwds()).toEqual({ kind: 'listed', cwds: [] })
    lsof.run = failedWith(LSOF_FOUND_NONE, '')
    expect(new OsProcessTable(claudeClient.processes).clientCwds()).toEqual({ kind: 'listed', cwds: [] })
    lsof.run = failedWith(LSOF_FOUND_NONE, 'p101\nfcwd\nn/trees/1\n')
    expect(new OsProcessTable(claudeClient.processes).clientCwds()).toEqual({ kind: 'listed', cwds: ['/trees/1'] })
  })

  it('a search that failed is unreadable and says why, never an empty list', () => {
    lsof.run = failedWith(LSOF_REFUSED, 'n/trees/1\n')
    expect(new OsProcessTable(claudeClient.processes).clientCwds()).toEqual({ kind: 'unreadable', why: `lsof exited ${LSOF_REFUSED}` })
  })
})
