import type { Invocation, Refusal, Role, SessionPolicy, SessionRights, SessionSpec } from '../../ports/client/contract.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { policyOf, ROLE_CONTRACTS } from '../../policy/role-contract.js'
import { WINDOW_RESUME_REFUSAL, windowCommand } from '../../ports/client/claude/adapter.js'
import { SECOND_CLIENT_PROBE_PROMPT } from '../../ports/client/role-policy.js'
import { claudeClient } from './claude-client.js'

const ADAPTER = path.join(import.meta.dirname, '..', '..', 'ports', 'client', 'claude', 'adapter.ts')
const ROLES = Object.keys(ROLE_CONTRACTS) as Role[]
const FORMS: readonly string[] = ['card', 'headless', 'window'] satisfies SessionRights['form'][]
const SESSION = 'sess-3124'
const MODEL_PICK = 'autoPick'

function specOf(role: Role, policy: SessionPolicy, kind: SessionSpec['kind'] = 'start'): SessionSpec {
  return { kind, role, session: SESSION, cwd: '/tree', prompt: 'the prompt', addDirs: ['/more'], pick: { model: null }, policy }
}

function started(spec: SessionSpec): Invocation {
  const result = claudeClient.invocation(spec)
  if ('kind' in result)
    throw new Error(result.reason)
  return result
}

function windowFromTheContract(over: Partial<SessionRights> = {}): string {
  const { command, args } = started({ ...specOf('window', { ...policyOf('window'), ...over }), prompt: '', addDirs: [] })
  return [command, ...args].join(' ')
}

function rightsOfTheCommand(command: string): SessionRights {
  const words = command.split(' ')
  return {
    form: words.includes('-p') ? 'headless' : words.includes('--mcp-config') ? 'window' : 'card',
    profile: words.includes('--settings') ? 'sandboxed' : 'client-default',
    mcpOff: words.includes('--strict-mcp-config'),
    narrowedTools: words.includes('--tools'),
    userInstructions: !command.includes('claudeMdExcludes'),
    resumable: words.includes('--session-id'),
    secondClientProbe: command.includes(SECOND_CLIENT_PROBE_PROMPT),
  }
}

function enclosingFunction(node: ts.Node): string {
  for (let at: ts.Node | undefined = node; at !== undefined; at = at.parent) {
    if (ts.isFunctionDeclaration(at) && at.name !== undefined)
      return at.name.text
  }
  return 'the module'
}

function handsTheRoleOn(node: ts.Identifier): boolean {
  return ts.isParameter(node.parent) || (ts.isCallExpression(node.parent) && node.parent.expression.getText() === MODEL_PICK)
}

function namesAMessageField(node: ts.Identifier): boolean {
  return ts.isPropertySignature(node.parent) || (ts.isPropertyAccessExpression(node.parent) && /\bmessage$/.test(node.parent.expression.getText()))
}

function declaresCapabilities(node: ts.Node): boolean {
  return ts.isPropertyAssignment(node) && node.name.getText() === 'capabilities'
}

function readsOfTheRole(source: string): string[] {
  const roleNames = ROLES.filter(role => !FORMS.includes(role)) as string[]
  const readers = new Set<string>()
  const visit = (node: ts.Node): void => {
    if (declaresCapabilities(node))
      return
    const readsIt = ts.isIdentifier(node) && node.text === 'role' && !handsTheRoleOn(node) && !namesAMessageField(node)
    const namesOne = (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) && roleNames.includes(node.text)
    if (readsIt || namesOne)
      readers.add(enclosingFunction(node))
    ts.forEachChild(node, visit)
  }
  visit(ts.createSourceFile('adapter.ts', source, ts.ScriptTarget.Latest, true))
  return [...readers].sort()
}

describe('the Claude adapter carries out the role contract', () => {
  it('two roles with one policy get one command line from the Claude adapter', () => {
    for (const owner of ROLES) {
      const policy = policyOf(owner, { gateCommands: ['pnpm run gate'] })
      for (const kind of ['start', 'resume'] as const) {
        const [first, ...others] = ROLES.map(role => claudeClient.invocation(specOf(role, policy, kind)))
        for (const other of others)
          expect(other, `${owner} ${kind}`).toEqual(first)
      }
    }
    const lines = ROLES.map(role => JSON.stringify(started(specOf('ghost', policyOf(role)))))
    expect(new Set(lines).size).toBe(ROLES.length)
  })

  it('the Claude adapter reads the role only to pick a model', () => {
    const source = readFileSync(ADAPTER, 'utf8')
    expect(readsOfTheRole(source)).toEqual([MODEL_PICK])
    expect(readsOfTheRole(`${source}\nfunction planted(spec: SessionSpec): boolean { return spec.role === 'window' }\n`)).toEqual([MODEL_PICK, 'planted'])
    expect(readsOfTheRole(`${source}\nfunction planted({ role }: SessionSpec): Role { return role }\n`)).toEqual([MODEL_PICK, 'planted'])
    expect(readsOfTheRole(`${source}\nconst PLANTED = new Set(['launch'])\n`)).toEqual([MODEL_PICK, 'the module'])
    expect(readsOfTheRole(`${source}\nconst PLANTED = { ghost: true }\n`)).toEqual([MODEL_PICK, 'the module'])
  })

  it('a policy that allows no resume is refused one whatever the role', () => {
    for (const role of ROLES) {
      for (const form of ['card', 'headless', 'window'] as const) {
        const policy = { ...policyOf(role), form }
        const refusal = claudeClient.invocation(specOf(role, { ...policy, resumable: false }, 'resume')) as Refusal
        expect(refusal, `${role} ${form}`).toEqual({ kind: 'refused', reason: form === 'window' ? WINDOW_RESUME_REFUSAL : 'the policy of this session allows no resume' })
        const { args } = started(specOf(role, { ...policy, resumable: true }, 'resume'))
        expect(args[args.indexOf('--resume') + 1], `${role} ${form}`).toBe(SESSION)
        expect(started(specOf(role, { ...policy, resumable: false })).args, `${role} ${form}`).not.toContain('--resume')
      }
    }
  })

  it('the command that opens the window keeps the rights of the window contract', () => {
    const { writes, ...rights } = ROLE_CONTRACTS.window.rights
    expect(writes).toEqual(['tree'])
    expect(rightsOfTheCommand(windowCommand({}))).toEqual(rights)
    expect(windowFromTheContract()).toBe(windowCommand({}))
    const others: Partial<SessionRights>[] = [{ form: 'card' }, { form: 'headless' }, { profile: 'sandboxed' }, { mcpOff: false }, { narrowedTools: true }, { userInstructions: false }]
    for (const other of others)
      expect(windowFromTheContract(other), JSON.stringify(other)).not.toBe(windowCommand({}))
  })

  it('the second client probe is allowed by its right and by no role', () => {
    const settings = (secondClientProbe: boolean): string => started(specOf('ghost', { ...policyOf('answer'), secondClientProbe })).args.join(' ')
    expect(settings(true)).toContain(SECOND_CLIENT_PROBE_PROMPT)
    expect(settings(false)).not.toContain(SECOND_CLIENT_PROBE_PROMPT)
  })
})
