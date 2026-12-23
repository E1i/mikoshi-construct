import type { LadderSteps } from '../../ladder/ladder-starter.js'
import type { PreparedTask } from '../../ladder/supervise.js'
import type { StarterPorts } from '../../nodes/launch/launch-starter.js'
import type { RoleRights, RoleWrite } from '../../policy/role-contract.js'
import type { ClientAdapter, Role, SessionPolicy, SessionSpec } from '../../ports/client/contract.js'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parkingFileText } from '../../../src/card/parking.js'
import { contourSchemaNames, readContourSchema, violations } from '../../contract/contours.js'
import { QUESTION_KINDS } from '../../core/question.js'
import { LadderCardStarter } from '../../ladder/ladder-starter.js'
import { sessionParams } from '../../ladder/supervise.js'
import { fullReview } from '../../nodes/review/review-depth.js'
import { reviewSession } from '../../nodes/review/reviewer.js'
import { instructionShaOf, ROLE_CONTRACTS } from '../../policy/role-contract.js'
import { answerPolicy, launchPolicy } from '../../ports/client/role-policy.js'
import { reviewSessionSpawner, sessionSpawner } from '../../ports/session.js'
import { claudeClient } from '../client/claude-client.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const TREE = '/trees/own'
const CARD = 9401
const REFUSED = 'the spec is recorded, nothing is started'
const ROLES = Object.keys(ROLE_CONTRACTS) as Role[]
const ROLE_SCHEMA = readContourSchema('role')
const PLAIN_POLICY: SessionPolicy = { profile: 'client-default', gateCommands: [], writePaths: [], mcpOff: true }
const WRITE_OF_PATH: Readonly<Record<string, RoleWrite>> = { '/answer/question.md': 'question-file', '/answer/proofs.json': 'proofs-file' }

function recordingClient(): { client: ClientAdapter, specs: SessionSpec[] } {
  const specs: SessionSpec[] = []
  const invocation: ClientAdapter['invocation'] = (spec) => {
    if (spec.session === '')
      return claudeClient.invocation(spec)
    specs.push(spec)
    return { kind: 'refused', reason: REFUSED }
  }
  return { client: { ...claudeClient, invocation }, specs }
}

function specOfThe(role: Role, start: (client: ClientAdapter) => void): SessionSpec {
  const { client, specs } = recordingClient()
  start(client)
  expect(specs.map(spec => spec.role)).toEqual([role])
  return specs[0]!
}

function rightsOf(policy: SessionPolicy, cwd: string, ownTree: string): RoleRights {
  const files = policy.writePaths.map(file => WRITE_OF_PATH[file]!)
  return { profile: policy.profile, mcpOff: policy.mcpOff, writes: cwd === ownTree ? ['tree', ...files] : files }
}

function reviewRights(): RoleRights {
  const lease = { taskKey: 'review:1', queue: 'review' as const, cardId: CARD, pr: 1, head: 'a'.repeat(40), leaseGen: 1, actor: 'worker:review:w' }
  const { tree, verdictPath: _verdict, ...params } = reviewSession('/repo', '/reviews', 'review-session', lease, fullReview('a fixed plan'), {})
  const spec = specOfThe('review', client => expect(() => reviewSessionSpawner(client)(params)).toThrow(REFUSED))
  return rightsOf(spec.policy, spec.cwd, tree)
}

function ghostRights(): RoleRights {
  const task = { worktree: TREE, sessionId: 'ghost-session', approvedText: 'p', reportPath: '/r', stderrPath: '/e', card: { id: CARD } } as PreparedTask
  const spec = specOfThe('ghost', client => expect(() => sessionSpawner(client)(sessionParams(client, task))).toThrow(REFUSED))
  return rightsOf(spec.policy, spec.cwd, TREE)
}

function ladderRights(): RoleRights {
  const body = parkingFileText({ card: `#${CARD} a-card [implement/netwatch/M/ladder/auto] · depends — · blocks —`, branch: `feat/card-${CARD}`, touches: ['scripts/bus/**'], continue: 'stop', who: 'shift', body: 'Do the card.' })
  const steps: LadderSteps = { stepOf: () => ({ kind: 'review' }), tree: () => TREE, brief: () => '/brief.md', tasksFile: () => '/tasks.json', body: () => 'the step' }
  const spec = specOfThe('ladder', (client) => {
    const ports = { client, read: () => body, base: () => 'b'.repeat(40), uuid: () => 'ladder-session', prompt: () => 'p' } as unknown as StarterPorts
    const start = new LadderCardStarter({ launchDir: '/launch', claude: 'client', treePr: 'tree-pr', repo: '/repo' }, ports, steps).start({ cardId: CARD, lane: 'lane-x' })
    expect(start).toMatchObject({ kind: 'refused', denial: { detail: REFUSED } })
  })
  return rightsOf(spec.policy, spec.cwd, TREE)
}

function argsOf(role: Role, policy: Partial<SessionPolicy>): string[] {
  const invocation = claudeClient.invocation({ kind: 'start', role, session: 's', cwd: TREE, prompt: 'p', addDirs: [], pick: { model: null }, policy: { ...PLAIN_POLICY, ...policy } })
  if ('kind' in invocation)
    throw new Error(invocation.reason)
  return invocation.args
}

function wordsAddedBy(policy: Partial<SessionPolicy>, plain: Partial<SessionPolicy>): string[] {
  const without = argsOf('ghost', plain)
  return argsOf('ghost', policy).filter(word => !without.includes(word))
}

function mcpOffWords(): string[] {
  return wordsAddedBy({ mcpOff: true }, { mcpOff: false })
}

function sandboxWords(): string[] {
  return wordsAddedBy({ profile: 'sandboxed' }, { profile: 'client-default' })
}

function windowStart(): Pick<RoleRights, 'profile' | 'mcpOff'> {
  const args = argsOf('window', { profile: 'sandboxed', mcpOff: false })
  const carries = (words: string[]): boolean => words.every(word => args.includes(word))
  return { profile: carries(sandboxWords()) ? 'sandboxed' : 'client-default', mcpOff: carries(mcpOffWords()) }
}

function unknownSchemas(names: readonly (string | null)[]): string[] {
  const known = contourSchemaNames()
  return names.filter((name): name is string => name !== null && !known.includes(name))
}

function readFrom(texts: Readonly<Record<string, string>>): (file: string) => string | null {
  return file => texts[file] ?? null
}

describe('the role contract', () => {
  it('every role of the client contract has a record the schema accepts', () => {
    const everyRole: Record<Role, true> = { launch: true, answer: true, review: true, ladder: true, ghost: true, window: true }
    expect([...ROLES].sort()).toEqual(Object.keys(everyRole).sort())
    for (const role of ROLES) {
      expect(violations(ROLE_CONTRACTS[role], ROLE_SCHEMA), role).toEqual([])
      expect(ROLE_CONTRACTS[role], role).toMatchObject({ contract: 1, version: 1 })
    }
  })

  it('the schema refuses a record without a part, with a part of its own, or of another form', () => {
    const { decides: _decides, ...withoutDecides } = ROLE_CONTRACTS.launch
    expect(violations(withoutDecides, ROLE_SCHEMA)).toEqual(['decides: missing'])
    expect(violations({ ...ROLE_CONTRACTS.launch, model: 'm' }, ROLE_SCHEMA)).toEqual(['model: unknown key'])
    expect(violations({ ...ROLE_CONTRACTS.launch, contract: 2 }, ROLE_SCHEMA)).toEqual(['contract: expected 1'])
  })

  it('the rights in the contract are the rights the code gives the role', () => {
    const given: Record<Exclude<Role, 'window'>, RoleRights> = {
      launch: rightsOf(launchPolicy([]), TREE, TREE),
      answer: rightsOf(answerPolicy([], Object.keys(WRITE_OF_PATH)), TREE, TREE),
      review: reviewRights(),
      ladder: ladderRights(),
      ghost: ghostRights(),
    }
    for (const [role, rights] of Object.entries(given))
      expect(ROLE_CONTRACTS[role as Role].rights, role).toEqual(rights)
    expect(mcpOffWords()).toHaveLength(1)
    expect(sandboxWords()).not.toEqual([])
    expect(ROLE_CONTRACTS.window.rights).toEqual({ ...windowStart(), writes: ['tree'] })
  })

  it('every record names a schema that exists or none, and an invented name is refused', () => {
    const named = ROLES.flatMap(role => [...ROLE_CONTRACTS[role].accepts, ...ROLE_CONTRACTS[role].returns]).map(record => record.schema)
    expect(unknownSchemas(named)).toEqual([])
    expect(named.some(name => name !== null)).toBe(true)
    expect(unknownSchemas([null, 'question', 'invented'])).toEqual(['invented'])
  })

  it('the window decides the question kinds that are the window\'s and every other role decides none', () => {
    const windowKinds = Object.entries(QUESTION_KINDS).filter(([, decider]) => decider === 'window').map(([kind]) => kind)
    expect(windowKinds.length).toBeGreaterThan(0)
    for (const role of ROLES)
      expect(ROLE_CONTRACTS[role].decides, role).toEqual(role === 'window' ? windowKinds : [])
  })

  it('the schema lists every question kind and no other', () => {
    expect(ROLE_SCHEMA.properties!.decides!.items!.enum).toEqual(Object.keys(QUESTION_KINDS))
  })

  it('every file of an instruction is in the repository', () => {
    const files = ROLES.flatMap(role => ROLE_CONTRACTS[role].instruction)
    expect(files.filter(file => !existsSync(path.join(REPO_ROOT, file)))).toEqual([])
    for (const role of ROLES)
      expect(instructionShaOf(role, file => readFileSync(path.join(REPO_ROOT, file), 'utf8')), role).toMatch(/^[0-9a-f]{64}$/)
  })

  it('the hash of an instruction changes with any of its files and a missing file is named', () => {
    for (const role of ROLES) {
      const files = ROLE_CONTRACTS[role].instruction
      const texts = Object.fromEntries(files.map(file => [file, `text of ${file}`]))
      const sha = instructionShaOf(role, readFrom(texts))
      expect(sha, role).toBe(createHash('sha256').update(JSON.stringify(files.map(file => [file, texts[file]]))).digest('hex'))
      for (const file of files) {
        expect(instructionShaOf(role, readFrom({ ...texts, [file]: 'changed' })), file).not.toBe(sha)
        const { [file]: _missing, ...rest } = texts
        expect(() => instructionShaOf(role, readFrom(rest))).toThrow(`the instruction of the role ${role} is missing its file ${file}`)
      }
      expect(instructionShaOf(role, readFrom({ ...texts, [files[0]!]: '' })), role).not.toBe(sha)
    }
  })
})
