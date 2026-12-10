import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { claudeAdapterWith } from '../../../ports/client/claude/adapter.js'
import { codexAdapter } from '../../../ports/client/codex/adapter.js'
import { answerPolicy, launchPolicy, roleCommandsOf, SANDBOX_EXCLUDED_COMMANDS, SECOND_CLIENT_PROBE_PROMPT } from '../../../ports/client/role-policy.js'
import { settingsFlag, shiftSettings } from '../../../ports/shift-settings.js'
import { secondClientStep } from '../../../release/consumer-smoke.js'

const GATE = ['pnpm run quality']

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
  const invocation = claudeAdapterWith({ shiftSettings, settingsFlag }).invocation({ kind: 'start', role: 'launch', session: 'session-1', cwd: tree, prompt: 'p', addDirs: [], pick: { model: null }, policy: launchPolicy(GATE) })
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

describe('the role session policy has one source', () => {
  it('a launch session is sandboxed with the tree gate, no extra write path and its card tools', () => {
    expect(launchPolicy(GATE, [])).toEqual({ profile: 'sandboxed', gateCommands: GATE, writePaths: [], mcpOff: true, tools: [] })
  })

  it('an answer session is sandboxed with the tree gate and only the write paths it is given', () => {
    expect(answerPolicy(GATE, ['/factory/answer/q.md'])).toEqual({ profile: 'sandboxed', gateCommands: GATE, writePaths: ['/factory/answer/q.md'], mcpOff: true, tools: undefined })
  })

  it('only the launch role carries commands of its own, and only the exact read-only second client call in its own tree', () => {
    expect(roleCommandsOf('launch', '/tree')).toEqual([`${SECOND_CLIENT_EXEC} --json -s read-only -C /tree '${SECOND_CLIENT_PROBE_PROMPT}'`])
    expect(roleCommandsOf('launch', '/tree').every(command => !command.includes('*'))).toBe(true)
    for (const role of ['answer', 'review', 'ladder', 'ghost', 'window'] as const)
      expect(roleCommandsOf(role, '/tree'), role).toEqual([])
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
      const invocation = claudeAdapterWith({ shiftSettings, settingsFlag }).invocation({ kind: 'start', role: 'answer', session: 'session-1', cwd: tree, prompt: 'p', addDirs: [], pick: { model: null }, policy: answerPolicy(GATE, []) })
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
