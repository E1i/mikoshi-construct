import type { Role, SessionPolicy, SessionReading, SessionSpec } from '../../ports/client/contract.js'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { policyOf, ROLE_CONTRACTS } from '../../policy/role-contract.js'
import { codexAdapter } from '../../ports/client/codex/adapter.js'

const TREE = '/tree'
const W1 = path.join(import.meta.dirname, 'fixtures', 'codex-w1.jsonl')
const NOTHING_ASKED: SessionPolicy = { ...policyOf('review'), mcpOff: false }
const BOOT_ERROR = 'error: unexpected argument found\n'

const roots: string[] = []
let home = ''

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'codex-guarantees-home-'))
  roots.push(home)
  vi.stubEnv('CODEX_HOME', home)
})

afterEach(() => {
  vi.unstubAllEnvs()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function aFile(text: string): string {
  const root = mkdtempSync(path.join(tmpdir(), 'codex-guarantees-'))
  roots.push(root)
  const file = path.join(root, 'captured')
  writeFileSync(file, text)
  return file
}

function aReview(overrides: Partial<SessionSpec> = {}): SessionSpec {
  return { kind: 'start', role: 'review', session: 'core-session', cwd: TREE, prompt: 'Review this change.', addDirs: [], pick: { model: null }, policy: NOTHING_ASKED, ...overrides }
}

function read(stdoutPath: string | null, stderrPath: string | null, exitCode: number | null): SessionReading {
  return codexAdapter.reading({ session: 'core-session', cwd: TREE, stdoutPath, stderrPath, exitCode })
}

describe('the guarantees of the client', () => {
  it('holds write confinement and MCP off, and nothing else', () => {
    expect(codexAdapter.capabilities.guarantees).toEqual({ allowlist: false, writeConfinement: true, mcpOff: true, toolNarrowing: false, guardFailsClosed: false })
  })

  it('a policy asking for MCP off runs, until the config of the client home names a server', () => {
    const asked = aReview({ policy: { ...NOTHING_ASKED, mcpOff: true } })
    expect(codexAdapter.invocation(asked)).toHaveProperty('args')
    const config = path.join(home, 'config.toml')
    writeFileSync(config, '[mcp_servers.construct]\ncommand = "x"\n')
    expect(codexAdapter.invocation(asked)).toEqual({ kind: 'refused', reason: expect.stringMatching(/MCP off.*names an MCP server/) })
    expect(codexAdapter.invocation(aReview())).toHaveProperty('args')
  })

  it.each<[string, Partial<SessionPolicy>]>([
    ['allowlist', { gateCommands: ['pnpm run quality'] }],
    ['toolNarrowing', { tools: ['web'] }],
  ])('a policy asking for %s is a refusal naming it', (guarantee, asked) => {
    expect(codexAdapter.invocation(aReview({ policy: { ...NOTHING_ASKED, ...asked } }))).toEqual({ kind: 'refused', reason: expect.stringContaining(guarantee) })
  })

  it('a refusal names every guarantee that is missing', () => {
    const invocation = codexAdapter.invocation(aReview({ policy: { ...NOTHING_ASKED, tools: ['web'], gateCommands: ['pnpm run quality'] } }))
    expect(invocation).toEqual({ kind: 'refused', reason: expect.stringMatching(/allowlist, toolNarrowing/) })
  })

  it('a sandboxed profile asks only for the confinement it holds and runs read-only', () => {
    expect(codexAdapter.invocation(aReview({ policy: { ...NOTHING_ASKED, profile: 'sandboxed' } }))).toMatchObject({ args: expect.arrayContaining(['read-only']) })
  })

  it('an empty list of tools narrows nothing and asks for nothing', () => {
    expect(codexAdapter.invocation(aReview({ policy: { ...NOTHING_ASKED, tools: [] } }))).toHaveProperty('args')
  })

  it('paths to write are refused, because a read-only review would silently write none of them', () => {
    expect(codexAdapter.invocation(aReview({ policy: { ...NOTHING_ASKED, writePaths: ['/tree/report.md'] } }))).toEqual({ kind: 'refused', reason: expect.stringContaining('read-only') })
  })

  it('a further directory is refused and never dropped from a running session', () => {
    expect(codexAdapter.invocation(aReview({ addDirs: ['/elsewhere'] }))).toEqual({ kind: 'refused', reason: expect.stringContaining('addDirs') })
  })

  it('a session that writes its tree runs or is refused by its profile and not by its name', () => {
    const sandboxed = { ...NOTHING_ASKED, writesTree: true, profile: 'sandboxed' as const }
    expect(codexAdapter.invocation(aReview())).toHaveProperty('args')
    expect(codexAdapter.invocation(aReview({ policy: sandboxed }))).toMatchObject({ args: expect.arrayContaining(['--dangerously-bypass-approvals-and-sandbox']) })
    for (const role of Object.keys(ROLE_CONTRACTS) as Role[]) {
      expect(codexAdapter.invocation(aReview({ role })), role).toEqual(codexAdapter.invocation(aReview()))
      expect(codexAdapter.invocation(aReview({ role, policy: sandboxed })), role).toEqual(codexAdapter.invocation(aReview({ policy: sandboxed })))
      expect(codexAdapter.invocation(aReview({ role, policy: { ...NOTHING_ASKED, writesTree: true } })), role).toEqual({ kind: 'refused', reason: `this client writes a tree only in a session of the sandboxed profile, inside our fence: the session of the role ${role} writes its tree under the profile client-default` })
    }
  })

  it('a window is refused by the form of its session, before its writing and whatever its role', () => {
    for (const writesTree of [true, false])
      expect(codexAdapter.invocation(aReview({ policy: { ...NOTHING_ASKED, form: 'window', writesTree } }))).toEqual(codexAdapter.window())
  })

  it('the refusal of the writing comes before the resume and the guarantees of the policy', () => {
    const policy = { ...NOTHING_ASKED, writesTree: true, mcpOff: true }
    for (const kind of ['start', 'resume'] as const)
      expect(codexAdapter.invocation(aReview({ kind, policy })), kind).toEqual({ kind: 'refused', reason: expect.stringContaining('writes its tree') })
  })
})

describe('what the stream cannot say', () => {
  it('denials are null and never an empty list', () => {
    expect(read(W1, null, 0).denials).toBeNull()
    expect(read(null, null, null).denials).toBeNull()
  })

  it('the session of the client is the thread of thread.started, not the session of the core', () => {
    expect(read(W1, null, 0).clientSession).toBe('01a1aa9f-0000-4000-8000-000000000001')
    expect(read(aFile('{"type":"thread.started"}\n'), null, 0).clientSession).toBeNull()
    expect(read(null, null, null).clientSession).toBeNull()
  })
})

describe('a start that failed', () => {
  it('a nonzero exit with no stream line reads failed with the text of stderr', () => {
    expect(read(aFile(''), aFile(BOOT_ERROR), 2)).toMatchObject({ end: 'failed', failure: BOOT_ERROR.trim(), usage: null })
  })

  it('a line that does not parse is no stream line', () => {
    expect(read(aFile('not json\n'), aFile(BOOT_ERROR), 2)).toMatchObject({ end: 'failed', failure: BOOT_ERROR.trim() })
  })

  it('a nonzero exit with empty or absent stderr still names the exit', () => {
    expect(read(aFile(''), aFile('  \n'), 2)).toMatchObject({ end: 'failed', failure: expect.stringContaining('exited 2') })
    expect(read(null, null, 137)).toMatchObject({ end: 'failed', failure: expect.stringContaining('exited 137') })
    expect(read(null, path.join(tmpdir(), 'no-such-codex-stderr'), 1)).toMatchObject({ end: 'failed', failure: expect.stringContaining('exited 1') })
  })

  it('no stream with exit zero or an unknown exit stays missing', () => {
    expect(read(aFile(''), aFile(BOOT_ERROR), 0)).toMatchObject({ end: 'missing', failure: null })
    expect(read(aFile(''), aFile(BOOT_ERROR), null)).toMatchObject({ end: 'missing', failure: null })
  })

  it('a nonzero exit after a stream reads by the stream', () => {
    expect(read(W1, aFile(BOOT_ERROR), 1)).toMatchObject({ end: 'completed', failure: null })
    expect(read(aFile('{"type":"thread.started","thread_id":"t"}\n'), aFile(BOOT_ERROR), 1)).toMatchObject({ end: 'missing', failure: null, clientSession: 't' })
  })
})
