import type { SpawnSyncReturns } from 'node:child_process'
import type { Invocation, SessionPolicy, SessionSpec } from '../../ports/client/contract.js'
import type { ConsumerShell, SmokeCapability, SmokeRole, SmokeSetting } from '../../release/consumer-smoke.js'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { launchPolicy } from '../../ports/client/role-policy.js'
import {
  AdapterRoleSession,
  baseBranchOf,
  OUTSIDE_SANDBOX,
  prepareConsumer,
  SMOKE_ROLES,
  smokePlan,
  smokeRunId,
} from '../../release/consumer-smoke.js'

const HEAD = 'd601f94b99f7d601f94b99f7d601f94b99f7d601'

const SETTING: SmokeSetting = { head: HEAD, run: 'run00001', browserLab: '/opt/construct/bin/browser-lab.mjs', url: 'https://example.com', remote: 'https://github.com/o/scratch.git', ghRepo: 'o/scratch', secondClient: role => `second-client exec -C /scratch/trees/${role} ok` }

class ScratchRemote {
  readonly heads = new Set<string>()
  readonly pushes: string[] = []

  readonly shell: ConsumerShell = (command, args) => {
    if (command !== 'git')
      return ''
    if (args[0] === 'ls-remote')
      return [...this.heads].map(head => `0000000000000000000000000000000000000000\trefs/heads/${head}`).join('\n')
    if (args[0] === 'push') {
      const head = args[2]!.replace('HEAD:refs/heads/', '')
      if (this.heads.has(head))
        throw new Error(`git push origin ${args[2]} failed: ! [rejected] ${head} (already exists)`)
      this.heads.add(head)
      this.pushes.push(head)
    }
    return ''
  }

  prepare(run: string): void {
    prepareConsumer(HEAD, run, { root: mkdtempSync(path.join(tmpdir(), 'consumer-smoke-rerun-')), remote: SETTING.remote, construct: 'construct', preset: 'node-backend' }, this.shell)
  }
}

describe('a rerun on one head', () => {
  it('a rerun on the same head does not collide on its base branch', () => {
    const remote = new ScratchRemote()
    remote.heads.add('main')
    const first = smokeRunId()
    const second = smokeRunId()

    remote.prepare(first)

    expect(() => remote.prepare(second)).not.toThrow()
    expect(first).not.toBe(second)
    expect(remote.pushes).toEqual([baseBranchOf(HEAD, first), baseBranchOf(HEAD, second)])
  })

  it('the first push into an empty scratch repository goes to main, so the base branch never becomes its default', () => {
    const remote = new ScratchRemote()

    remote.prepare('run00001')
    remote.prepare('run00002')

    expect(remote.pushes).toEqual(['main', baseBranchOf(HEAD, 'run00001'), baseBranchOf(HEAD, 'run00002')])
  })
})

const spawnedWith = (fields: Partial<SpawnSyncReturns<string>>): SpawnSyncReturns<string> => ({ pid: 1, output: [], stdout: '', stderr: '', status: 0, signal: null, ...fields })

function sessionEndingWith(ended: SpawnSyncReturns<string>, transcript = ''): AdapterRoleSession {
  return new AdapterRoleSession(role => `/scratch/trees/${role}`, {
    sessionId: () => 'session-1',
    policyOf: () => ({ profile: 'client-default', gateCommands: [], writePaths: [], mcpOff: true }),
    invocationOf: spec => ({ command: 'client-bin', args: [], env: {}, stdin: spec.prompt }),
    spawn: () => ended,
    transcriptOf: () => transcript,
  })
}

describe('a step the session never ran', () => {
  const steps = smokePlan(SETTING).filter(step => step.role === 'launch')

  it('a step the session never ran names the reason of the session', () => {
    const records = sessionEndingWith(spawnedWith({ status: 1, stderr: 'Error: the workspace is not trusted\nrun the client once in it' })).run('launch', steps)

    expect(records).toHaveLength(steps.length)
    for (const record of records) {
      expect(record.exit).toBeNull()
      expect(record.output).toBe('the session never ran this command — the session exited 1: Error: the workspace is not trusted')
    }
  })

  it('names the tools the session was refused, the timeout that stopped it, or the spawn that failed', () => {
    const refused = JSON.stringify({ type: 'result', subtype: 'success', result: 'I could not run the commands.', permission_denials: [{ tool_name: 'Bash', tool_use_id: 'x', tool_input: {} }] })

    expect(sessionEndingWith(spawnedWith({ stdout: refused })).run('launch', steps)[0]!.output).toContain('the session was refused Bash')
    expect(sessionEndingWith(spawnedWith({ status: null, signal: 'SIGTERM' })).run('launch', steps)[0]!.output).toContain('the session was stopped by SIGTERM')
    expect(sessionEndingWith(spawnedWith({ status: null, error: new Error('spawn client-bin ENOENT') })).run('launch', steps)[0]!.output).toContain('the session did not start: spawn client-bin ENOENT')
    expect(sessionEndingWith(spawnedWith({ stdout: 'I need your approval first.' })).run('launch', steps)[0]!.output).toContain('the session ended saying: I need your approval first.')
  })

  it('takes the reason from the text of a result event that carries no denials', () => {
    const said = JSON.stringify({ type: 'result', subtype: 'success', result: 'The tree has no package.json.', permission_denials: [] })

    expect(sessionEndingWith(spawnedWith({ stdout: said })).run('launch', steps)[0]!.output).toBe('the session never ran this command — the session ended saying: The tree has no package.json.')
    expect(sessionEndingWith(spawnedWith({ status: 1, stdout: said, stderr: 'a stderr line that is not the reason' })).run('launch', steps)[0]!.output).toBe('the session never ran this command — the session exited 1: The tree has no package.json.')
  })
})

const SANDBOXED_ROLES = new Set<SmokeRole>(['launch', 'answer'])

const CLIENT_DEFAULT: SessionPolicy = { profile: 'client-default', gateCommands: [], writePaths: [], mcpOff: true }

const PRODUCT_GRANTED_HOST = 'registry.npmjs.org'

function productLikeInvocation(spec: SessionSpec): Invocation {
  const own = spec.policy.profile === 'sandboxed' ? ['--settings', JSON.stringify({ sandbox: { enabled: true, network: { allowLocalBinding: true, allowedDomains: [PRODUCT_GRANTED_HOST] } } })] : []
  return { command: 'client-bin', args: [...own, '--card'], env: {}, stdin: spec.prompt }
}

function grantedHosts(args: readonly string[]): string[] {
  const at = args.indexOf('--settings')
  if (at === -1)
    return []
  const settings = JSON.parse(args[at + 1]!) as { sandbox?: { network?: { allowedDomains?: string[] } } }
  return settings.sandbox?.network?.allowedDomains ?? []
}

describe('sandbox hosts per capability', () => {
  it('every role gets the same sandbox hosts for one capability', () => {
    const plan = smokePlan(SETTING)
    const granted = new Map<SmokeRole, string[]>()
    const session = new AdapterRoleSession(role => `/scratch/trees/${role}`, {
      sessionId: () => 'session-1',
      policyOf: role => SANDBOXED_ROLES.has(role) ? launchPolicy([]) : CLIENT_DEFAULT,
      invocationOf: productLikeInvocation,
      spawn: (_, args, cwd) => {
        granted.set(path.basename(cwd) as SmokeRole, grantedHosts(args))
        return spawnedWith({})
      },
      transcriptOf: () => '',
    })

    for (const role of SMOKE_ROLES)
      session.run(role, plan.filter(step => step.role === role))

    const hostsOfCapability = new Map<SmokeCapability, string>()
    for (const step of plan) {
      const known = hostsOfCapability.get(step.capability)
      expect(known ?? JSON.stringify(step.hosts), `${step.role} ${step.capability}`).toBe(JSON.stringify(step.hosts))
      hostsOfCapability.set(step.capability, JSON.stringify(step.hosts))
      for (const host of step.hosts) {
        if (OUTSIDE_SANDBOX.has(step.capability))
          expect(granted.get(step.role), `${step.role} ${step.capability} ${host}`).not.toContain(host)
        else
          expect(granted.get(step.role), `${step.role} ${step.capability} ${host}`).toContain(host)
      }
    }
    expect(JSON.parse(hostsOfCapability.get('codex-exec')!)).toEqual(expect.arrayContaining(['auth.openai.com', 'ab.chatgpt.com']))
    expect(JSON.parse(hostsOfCapability.get('gh-read')!)).toEqual(['api.github.com'])
    for (const role of SMOKE_ROLES) {
      expect(granted.get(role), role).toContain('api.github.com')
      expect(granted.get(role)!.filter(host => ['auth.openai.com', 'ab.chatgpt.com'].includes(host)), role).toEqual([])
    }
  })

  it('keeps the settings the product passed and adds the hosts to them', () => {
    const granted: string[][] = []
    const settings: unknown[] = []
    const session = new AdapterRoleSession(role => `/scratch/trees/${role}`, {
      sessionId: () => 'session-1',
      policyOf: () => launchPolicy([]),
      invocationOf: productLikeInvocation,
      spawn: (_, args) => {
        granted.push(grantedHosts(args))
        settings.push(JSON.parse(args[args.indexOf('--settings') + 1]!))
        expect(args.filter(arg => arg === '--settings')).toHaveLength(1)
        return spawnedWith({})
      },
      transcriptOf: () => '',
    })

    session.run('launch', smokePlan(SETTING).filter(step => step.role === 'launch'))

    expect(settings[0]).toMatchObject({ sandbox: { enabled: true, network: { allowLocalBinding: true } } })
    expect(granted[0]).toEqual(expect.arrayContaining([PRODUCT_GRANTED_HOST, 'github.com', 'api.github.com']))
  })

  it('grants the push and api hosts of an scp-form remote, which a URL parser cannot read', () => {
    const plan = smokePlan({ ...SETTING, remote: 'git@github.com:o/scratch.git' })
    const hostsOf = (capability: SmokeCapability): readonly string[] => plan.find(step => step.capability === capability)!.hosts

    expect(hostsOf('git-push')).toEqual(['github.com'])
    expect(hostsOf('gh-read')).toEqual(['api.github.com'])
    expect(hostsOf('pull-request')).toEqual(['api.github.com'])
  })
})
