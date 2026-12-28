import type { SessionPolicy } from '../../../ports/client/contract.js'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { CAPABILITY_SANDBOX_RULES, CODEX_READ_ONLY_COMMAND, CODEX_READ_ONLY_WRAPPER, SANDBOX_EXCLUDED_COMMANDS, WINDOW_COMMANDS } from '../../../../src/client-record.js'
import { policyOf } from '../../../policy/role-contract.js'
import { claudeAdapterWith } from '../../../ports/client/claude/adapter.js'
import { codexAdapter } from '../../../ports/client/codex/adapter.js'
import { roleCommandsOf, SECOND_CLIENT_PROBE_PROMPT } from '../../../ports/client/role-policy.js'
import { settingsFlag, shiftSettings } from '../../../ports/shift-settings.js'
import { CLAIMED_CAPABILITIES } from '../../../release/consumer-smoke.js'
import { secondClientStep } from '../../../release/smoke-client.js'

const GATE = ['pnpm run quality']

const CONSUMER_TEMPLATE_SETTINGS = path.resolve(import.meta.dirname, '../../../../templates/ai/claude/_claude/settings.json')

interface SandboxLayer {
  excludedCommands?: string[]
  network?: { allowMachLookup?: readonly string[] }
}

function sandboxLayerOf(args: readonly string[]): SandboxLayer {
  const at = args.indexOf('--settings')
  return at === -1 ? {} : (JSON.parse(args[at + 1]!) as { sandbox?: SandboxLayer }).sandbox ?? {}
}

function carriesEveryRule(sandbox: SandboxLayer): boolean {
  return Object.values(CAPABILITY_SANDBOX_RULES).every(rule =>
    rule.excludedCommands.every(command => (sandbox.excludedCommands ?? []).includes(command))
    && rule.allowMachLookup.every(service => (sandbox.network?.allowMachLookup ?? []).includes(service)))
}

describe('every role session and the consumer template read the one capability sandbox table', () => {
  it('names only capabilities the consumer smoke claims, and holds the second client and the gh TLS lookup', () => {
    expect(Object.keys(CAPABILITY_SANDBOX_RULES).every(capability => (CLAIMED_CAPABILITIES as readonly string[]).includes(capability))).toBe(true)
    expect(Object.keys(CAPABILITY_SANDBOX_RULES)).toEqual(expect.arrayContaining(['codex-exec', 'gh-read']))
  })

  it('the --settings of launch, answer and review carry every rule of the table', () => {
    const tree = mkdtempSync(path.join(tmpdir(), 'capability-sandbox-'))
    try {
      const claude = claudeAdapterWith({ shiftSettings, settingsFlag })
      for (const role of ['launch', 'answer', 'review'] as const) {
        const invocation = claude.invocation({ kind: 'start', role, session: 'session-1', cwd: tree, prompt: 'p', addDirs: [], pick: { model: null }, policy: policyOf(role, { gateCommands: GATE }) })
        if ('kind' in invocation)
          throw new Error(invocation.reason)
        expect(carriesEveryRule(sandboxLayerOf(invocation.args)), role).toBe(true)
      }
    }
    finally {
      rmSync(tree, { recursive: true, force: true })
    }
  })

  it('the window loads the project layer, and the consumer template carries every rule of the table there', () => {
    const invocation = claudeAdapterWith({ shiftSettings, settingsFlag }).invocation({ kind: 'start', role: 'window', session: 'session-1', cwd: '/tree', prompt: 'p', addDirs: [], pick: { model: null }, policy: policyOf('window') })
    if ('kind' in invocation)
      throw new Error(invocation.reason)
    expect(carriesEveryRule(sandboxLayerOf(invocation.args))).toBe(false)
    const template = JSON.parse(readFileSync(CONSUMER_TEMPLATE_SETTINGS, 'utf8')) as { sandbox?: SandboxLayer }
    expect(carriesEveryRule(template.sandbox ?? {})).toBe(true)
  })
})

const SECOND_CLIENT_EXEC = SANDBOX_EXCLUDED_COMMANDS[0]!.replace(/ \*$/, '')

const BASH_RULE = /^Bash\((.*)\)$/s

function allowedBy(rule: string, command: string): boolean {
  const pattern = BASH_RULE.exec(rule)?.[1]
  if (pattern === undefined)
    return false
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')
  return new RegExp(`^${escaped}$`, 's').test(command)
}

function launchInvocation(tree: string): { args: string[] } {
  const invocation = claudeAdapterWith({ shiftSettings, settingsFlag }).invocation({ kind: 'start', role: 'launch', session: 'session-1', cwd: tree, prompt: 'p', addDirs: [], pick: { model: null }, policy: policyOf('launch', { gateCommands: GATE }) })
  if ('kind' in invocation)
    throw new Error(invocation.reason)
  return invocation
}

function allowListOf(args: string[]): string[] {
  return (JSON.parse(args[args.indexOf('--settings') + 1]!) as { permissions: { allow: string[] } }).permissions.allow
}

function launchAllowList(tree: string): string[] {
  return allowListOf(launchInvocation(tree).args)
}

interface ConsumerTemplateSettings {
  permissions: { allow: string[], ask: string[] }
  sandbox: { excludedCommands: string[], filesystem: { denyWrite: string[] } }
}

const CONSUMER_WRAPPER = path.resolve(import.meta.dirname, '../../../../templates/ai/claude', CODEX_READ_ONLY_WRAPPER)

const WRAPPER_REFUSED = 2

function runWrapper(fakeBin: string, args: readonly string[]): { status: number | null, stdout: string } {
  const ran = spawnSync(process.execPath, [CONSUMER_WRAPPER, ...args], { encoding: 'utf8', env: { ...process.env, PATH: fakeBin } })
  return { status: ran.status, stdout: ran.stdout }
}

describe('the window runs the second client only through the read-only wrapper', () => {
  const template = JSON.parse(readFileSync(CONSUMER_TEMPLATE_SETTINGS, 'utf8')) as ConsumerTemplateSettings
  const tree = '/consumer/tree'
  const readOnlyCall = `${SECOND_CLIENT_EXEC} --json -s read-only -C ${tree} '${SECOND_CLIENT_PROBE_PROMPT}'`
  const directCalls = [
    readOnlyCall,
    `${readOnlyCall} --dangerously-bypass-approvals-and-sandbox`,
    `${readOnlyCall} --yolo`,
    `${readOnlyCall} --full-auto`,
    `${readOnlyCall} -s danger-full-access`,
    `${readOnlyCall} -s workspace-write`,
    `${readOnlyCall} --sandbox danger-full-access`,
    `${readOnlyCall} -c sandbox_mode="danger-full-access"`,
    `${readOnlyCall} --config sandbox_mode="danger-full-access"`,
    `${readOnlyCall} -p unsandboxed`,
    `${readOnlyCall} --profile unsandboxed`,
    `${SECOND_CLIENT_EXEC} --json -s read-only --dangerously-bypass-approvals-and-sandbox -C ${tree} 'x'`,
  ]

  it('the consumer template allows every window command and runs it outside the sandbox', () => {
    expect(WINDOW_COMMANDS.length).toBeGreaterThan(0)
    for (const command of WINDOW_COMMANDS) {
      expect(template.permissions.allow, command).toContain(`Bash(${command})`)
      expect(template.sandbox.excludedCommands, command).toContain(command)
    }
  })

  it('the consumer template allows no direct call of the second client, with or without a flag that lifts read-only', () => {
    for (const command of directCalls)
      expect(template.permissions.allow.some(rule => allowedBy(rule, command)), command).toBe(false)
  })

  it('the consumer template asks before the wrapper is edited and denies the sandbox a write to it', () => {
    expect(template.permissions.ask).toContain(`Edit(/${CODEX_READ_ONLY_WRAPPER})`)
    expect(template.sandbox.filesystem.denyWrite).toContain(`./${CODEX_READ_ONLY_WRAPPER}`)
  })

  it('the smoke window step is the wrapper call, allowed and outside the sandbox by the template', () => {
    const command = secondClientStep(codexAdapter, () => tree)('window')
    expect(command).toBe(`${CODEX_READ_ONLY_COMMAND} ${tree} '${SECOND_CLIENT_PROBE_PROMPT}'`)
    expect(template.permissions.allow.some(rule => allowedBy(rule, command)), command).toBe(true)
    expect(template.sandbox.excludedCommands.some(pattern => allowedBy(`Bash(${pattern})`, command)), command).toBe(true)
  })

  describe('the wrapper, against a fake second client on PATH', () => {
    let fakeBin = ''

    beforeAll(() => {
      fakeBin = mkdtempSync(path.join(tmpdir(), 'codex-read-only-'))
      const fakeClient = path.join(fakeBin, SECOND_CLIENT_EXEC.split(' ')[0]!)
      writeFileSync(fakeClient, '#!/bin/sh\nprintf \'%s\\n\' "$@"\n')
      chmodSync(fakeClient, 0o755)
    })

    afterAll(() => rmSync(fakeBin, { recursive: true, force: true }))

    it('passes the tree and the prompt as one read-only exec, the prompt after --', () => {
      for (const prompt of [SECOND_CLIENT_PROBE_PROMPT, '--yolo', 'resume'])
        expect(runWrapper(fakeBin, [tree, prompt]), prompt).toEqual({ status: 0, stdout: `${['exec', '--json', '-s', 'read-only', '-C', tree, '--', prompt].join('\n')}\n` })
    })

    it('refuses a missing prompt, an extra argument and a tree that reads as a flag, starting nothing', () => {
      for (const args of [[tree], [tree, 'p', '--yolo'], ['--yolo', 'p'], ['', 'p']])
        expect(runWrapper(fakeBin, args), args.join(' ')).toEqual({ status: WRAPPER_REFUSED, stdout: '' })
    })
  })
})

const SCRIPTS = path.resolve(import.meta.dirname, '../../..')
const ROLE_CONTRACT_FILE = 'policy/role-contract.ts'
const STATED_PROFILE = /\bprofile: '(sandboxed|client-default)'(?! \|)/g

const STATES_NO_ROLE: Readonly<Record<string, { profile: SessionPolicy['profile'], says: string }>> = {
  'ports/session.ts': { profile: 'client-default', says: 'const NOTHING_ASKED: SessionPolicy = {' },
  'release/smoke-client.ts': { profile: 'sandboxed', says: 'prompt: SECOND_CLIENT_PROBE_PROMPT,' },
}

function productFiles(): string[] {
  return readdirSync(SCRIPTS, { recursive: true, encoding: 'utf8' }).filter(file => file.endsWith('.ts') && !file.startsWith('tests/') && !file.includes('node_modules'))
}

function statedPoliciesIn(file: string): { profile: string, line: string }[] {
  return readFileSync(path.join(SCRIPTS, file), 'utf8').split('\n').flatMap(line => [...line.matchAll(STATED_PROFILE)].map(match => ({ profile: match[1]!, line })))
}

describe('the role session policy has one source', () => {
  it('no file outside the role contract states the rights of a role', () => {
    const stating = productFiles().filter(file => statedPoliciesIn(file).length > 0)
    expect(stating.sort()).toEqual([ROLE_CONTRACT_FILE, ...Object.keys(STATES_NO_ROLE)].sort())
    for (const [file, { profile, says }] of Object.entries(STATES_NO_ROLE)) {
      const stated = statedPoliciesIn(file)
      expect(stated.map(each => each.profile), file).toEqual([profile])
      expect(stated[0]!.line, file).toContain(says)
    }
  })

  it('only the launch role carries commands of its own, and only the exact read-only second client call in its own tree', () => {
    expect(roleCommandsOf(policyOf('launch'), '/tree')).toEqual([`${SECOND_CLIENT_EXEC} --json -s read-only -C /tree '${SECOND_CLIENT_PROBE_PROMPT}'`])
    expect(roleCommandsOf(policyOf('launch'), '/tree').every(command => !command.includes('*'))).toBe(true)
    for (const role of ['answer', 'review', 'ladder', 'ghost', 'window'] as const)
      expect(roleCommandsOf(policyOf(role), '/tree'), role).toEqual([])
  })

  it(`a launch session with no card does not allow ${SECOND_CLIENT_EXEC} with a wider sandbox before or after the tree, in another tree, with another prompt or by its bare pattern`, () => {
    const tree = mkdtempSync(path.join(tmpdir(), 'launch-no-card-wide-'))
    try {
      const allow = launchAllowList(tree)
      const wider = [
        `${SECOND_CLIENT_EXEC} -s danger-full-access -C ${tree} 'x'`,
        `${SECOND_CLIENT_EXEC} --dangerously-bypass-approvals-and-sandbox -C ${tree} 'x'`,
        `${SECOND_CLIENT_EXEC} --json -s workspace-write -C ${tree} 'x'`,
        `${SECOND_CLIENT_EXEC} --json -s danger-full-access -C ${tree} 'x'`,
        `${SECOND_CLIENT_EXEC} --json -s read-only -C /elsewhere 'x'`,
        `${SECOND_CLIENT_EXEC} 'x'`,
        `${SECOND_CLIENT_EXEC} --json -s read-only -C ${tree} --dangerously-bypass-approvals-and-sandbox '${SECOND_CLIENT_PROBE_PROMPT}'`,
        `${SECOND_CLIENT_EXEC} --json -s read-only -C ${tree} -c sandbox_mode="danger-full-access" '${SECOND_CLIENT_PROBE_PROMPT}'`,
        `${SECOND_CLIENT_EXEC} --json -s read-only -C ${tree} -s danger-full-access '${SECOND_CLIENT_PROBE_PROMPT}'`,
        `${SECOND_CLIENT_EXEC} --json -s read-only -C ${tree} '${SECOND_CLIENT_PROBE_PROMPT}' --dangerously-bypass-approvals-and-sandbox`,
        `${SECOND_CLIENT_EXEC} --json -s read-only -C ${tree} 'write a file'`,
      ]

      expect(allow).not.toContain(`Bash(${SANDBOX_EXCLUDED_COMMANDS[0]})`)
      for (const command of wider)
        expect(allow.some(rule => allowedBy(rule, command)), command).toBe(false)
    }
    finally {
      rmSync(tree, { recursive: true, force: true })
    }
  })

  it(`a launch session with no card allows ${SECOND_CLIENT_EXEC} in dontAsk`, () => {
    const tree = mkdtempSync(path.join(tmpdir(), 'launch-no-card-'))
    try {
      const command = secondClientStep(codexAdapter, () => tree)('launch')
      const invocation = launchInvocation(tree)

      expect(command.startsWith(`${SECOND_CLIENT_EXEC} --json -s read-only -C `), command).toBe(true)
      expect(invocation.args).toContain('dontAsk')
      expect(allowListOf(invocation.args).some(rule => allowedBy(rule, command)), command).toBe(true)
    }
    finally {
      rmSync(tree, { recursive: true, force: true })
    }
  })

  it(`an answer session gets no allow rule for ${SECOND_CLIENT_EXEC} from its role`, () => {
    const tree = mkdtempSync(path.join(tmpdir(), 'answer-no-card-'))
    try {
      const command = secondClientStep(codexAdapter, () => tree)('answer')
      const invocation = claudeAdapterWith({ shiftSettings, settingsFlag }).invocation({ kind: 'start', role: 'answer', session: 'session-1', cwd: tree, prompt: 'p', addDirs: [], pick: { model: null }, policy: policyOf('answer', { gateCommands: GATE }) })
      if ('kind' in invocation)
        throw new Error(invocation.reason)
      const settings = JSON.parse(invocation.args[invocation.args.indexOf('--settings') + 1]!) as { permissions: { allow: string[] } }

      expect(settings.permissions.allow.some(rule => allowedBy(rule, command)), command).toBe(false)
    }
    finally {
      rmSync(tree, { recursive: true, force: true })
    }
  })
})
