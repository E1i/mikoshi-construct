import type { SpawnSyncReturns } from 'node:child_process'
import type { SessionPolicy } from '../../ports/client/contract.js'
import type { SmokeRole, SmokeSetting } from '../../release/consumer-smoke.js'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SANDBOX_EXCLUDED_COMMANDS } from '../../../src/client-record.js'
import { claudeAdapterWith } from '../../ports/client/claude/adapter.js'
import { codexAdapter } from '../../ports/client/codex/adapter.js'
import { answerPolicy, launchPolicy } from '../../ports/client/role-policy.js'
import { settingsFlag, shiftSettings } from '../../ports/shift-settings.js'
import { AdapterRoleSession, OUTSIDE_SANDBOX, sandboxHostsOf, secondClientStep, SMOKE_ROLES, smokePlan } from '../../release/consumer-smoke.js'

interface SessionSandbox {
  excludedCommands?: string[]
  network?: { allowedDomains?: string[] }
}

const SANDBOXED_ROLES: ReadonlySet<SmokeRole> = new Set(['launch', 'answer'])

const CARD_ROLES = ['launch', 'answer', 'review'] as const

type CardRole = typeof CARD_ROLES[number]

const CLIENT_DEFAULT: SessionPolicy = { profile: 'client-default', gateCommands: [], writePaths: [], mcpOff: true }

const SECOND_CLIENT_CAPABILITY = 'codex-exec'

function excludedBy(pattern: string, command: string): boolean {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')
  return new RegExp(`^${escaped}$`, 's').test(command)
}

function sandboxOf(args: readonly string[]): SessionSandbox {
  const at = args.indexOf('--settings')
  expect(at, 'the session carries its settings').toBeGreaterThan(-1)
  return (JSON.parse(args[at + 1]!) as { sandbox?: SessionSandbox }).sandbox ?? {}
}

const spawned: SpawnSyncReturns<string> = { pid: 1, output: [], stdout: '', stderr: '', status: 0, signal: null }

describe('codex runs outside the sandbox in every role, by one list the sessions and the consumer smoke both read', () => {
  let root = ''
  const treeOf = (role: SmokeRole): string => path.join(root, role)

  beforeAll(() => {
    root = mkdtempSync(path.join(tmpdir(), 'codex-outside-sandbox-'))
    for (const role of SMOKE_ROLES)
      mkdirSync(treeOf(role))
  })

  afterAll(() => rmSync(root, { recursive: true, force: true }))

  function sessionSandboxes(): Map<SmokeRole, SessionSandbox> {
    const setting: SmokeSetting = { head: '0123456789abcdef0123456789abcdef01234567', run: 'run00001', browserLab: '/opt/construct/bin/browser-lab.mjs', url: 'https://example.com', remote: 'https://github.com/o/scratch.git', ghRepo: 'o/scratch', secondClient: secondClientStep(codexAdapter, treeOf) }
    const plan = smokePlan(setting)
    const claude = claudeAdapterWith({ shiftSettings, settingsFlag })
    const sandboxes = new Map<SmokeRole, SessionSandbox>()
    const session = new AdapterRoleSession(treeOf, {
      sessionId: () => 'session-1',
      policyOf: role => SANDBOXED_ROLES.has(role) ? launchPolicy(['pnpm run quality']) : CLIENT_DEFAULT,
      invocationOf: spec => claude.invocation(spec),
      spawn: (_, args, cwd) => {
        sandboxes.set(path.basename(cwd) as SmokeRole, sandboxOf(args))
        return spawned
      },
      transcriptOf: () => '',
    })
    for (const role of SMOKE_ROLES)
      session.run(role, plan.filter(step => step.role === role))
    return sandboxes
  }

  it('the role policy names the second client\'s headless command, and that command as the smoke runs it falls under it', () => {
    const command = secondClientStep(codexAdapter, treeOf)('review')
    expect(SANDBOX_EXCLUDED_COMMANDS.length).toBeGreaterThan(0)
    expect(SANDBOX_EXCLUDED_COMMANDS.some(pattern => excludedBy(pattern, command)), command).toBe(true)
  })

  it('the session settings the product builds for launch, answer and review list the second client among the sandbox\'s excluded commands', () => {
    const claude = claudeAdapterWith({ shiftSettings, settingsFlag })
    const productPolicy: Record<CardRole, SessionPolicy> = { launch: launchPolicy(['pnpm run quality']), answer: answerPolicy(['pnpm run quality'], []), review: CLIENT_DEFAULT }
    for (const role of CARD_ROLES) {
      const invocation = claude.invocation({ kind: 'start', role, session: 'session-1', cwd: treeOf(role), prompt: 'p', addDirs: [], pick: { model: null }, policy: productPolicy[role] })
      if ('kind' in invocation)
        throw new Error(invocation.reason)
      expect(sandboxOf(invocation.args).excludedCommands, role).toEqual(expect.arrayContaining([...SANDBOX_EXCLUDED_COMMANDS]))
    }
  })

  it('no role\'s session settings grant a host of the second client, since a command outside the sandbox takes none', () => {
    const plan = smokePlan({ head: '0123456789abcdef0123456789abcdef01234567', run: 'run00001', browserLab: '/opt/construct/bin/browser-lab.mjs', url: 'https://example.com', remote: 'https://github.com/o/scratch.git', ghRepo: 'o/scratch', secondClient: role => `second-client ${role}` })
    const secondClientHosts = plan.find(step => step.capability === SECOND_CLIENT_CAPABILITY)!.hosts
    expect(secondClientHosts.length).toBeGreaterThan(0)
    expect(sandboxHostsOf(plan).filter(host => secondClientHosts.includes(host))).toEqual([])
    for (const [role, sandbox] of sessionSandboxes())
      expect((sandbox.network?.allowedDomains ?? []).filter(host => secondClientHosts.includes(host)), role).toEqual([])
  })

  it('the consumer smoke treats the second client as outside the sandbox, beside the browser lab', () => {
    expect(OUTSIDE_SANDBOX.has(SECOND_CLIENT_CAPABILITY)).toBe(true)
    expect(OUTSIDE_SANDBOX.has('browser-lab')).toBe(true)
  })
})
