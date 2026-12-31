import type { QuestionDecider, QuestionKind } from '../../core/ports/question.js'
import type { LadderSteps } from '../../ladder/ladder-starter.js'
import type { PreparedTask } from '../../ladder/supervise.js'
import type { StarterPorts } from '../../nodes/launch/launch-starter.js'
import type { RoleRights, RoleWrite, Subagent } from '../../policy/role-contract.js'
import type { ClientAdapter, Role, SessionPolicy, SessionRights, SessionSpec } from '../../ports/client/contract.js'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { parkingFileText } from '../../../src/card/parking.js'
import { contourSchemaNames, readContourSchema, violations } from '../../contract/contours.js'
import { Rejection } from '../../core/events/stored-event.js'
import { FACTORY_ROOT, FACTORY_RUNTIME } from '../../core/layout/factory-paths.js'
import { QUESTION_KINDS } from '../../core/ports/question.js'
import { treePullRequestsOf } from '../../core/repositories/tree-pull-request-repository.js'
import { LadderCardStarter } from '../../ladder/ladder-starter.js'
import { sessionParams } from '../../ladder/supervise.js'
import { ownerQuestionPath } from '../../nodes/answer/answer-prompts.js'
import { claudeAnswerer } from '../../nodes/answer/answerer.js'
import { proofsPath } from '../../nodes/answer/finding-proofs.js'
import { ShiftCardStarter } from '../../nodes/launch/launch-starter.js'
import { claudeResume } from '../../nodes/launch/tree-pr-process.js'
import { fullReview } from '../../nodes/review/review-depth.js'
import { reviewSession } from '../../nodes/review/review-session.js'
import { endedSubagentStampOf, instructionShaOf, mayDecide, policyOf, ROLE_CONTRACTS, roleStampOf, startedSubagentStampOf, SUBAGENT_CONTRACTS, subagentInstructionShaOf, WINDOW_TURN_RIGHTS, windowTurnPolicy } from '../../policy/role-contract.js'
import { windowCommand } from '../../ports/client/claude/adapter.js'
import { factoryText, textUnder } from '../../ports/repository-text.js'
import { sessionSpawner } from '../../ports/session.js'
import { busOnFakeStore, treePrBusOnFakeStore } from '../bus/bus-fake.js'
import { claudeClient } from '../client/claude-client.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const TREE = '/trees/own'
const CARD = 9401
const REFUSED = 'the spec is recorded, nothing is started'
const ROLES = Object.keys(ROLE_CONTRACTS) as Role[]
const SUBAGENTS = Object.keys(SUBAGENT_CONTRACTS) as Subagent[]
const ROLE_SCHEMA = readContourSchema('role')
const { appendEvent, openBus } = busOnFakeStore(DatabaseSync, Rejection)
const temporaries: string[] = []

afterEach(() => {
  for (const dir of temporaries.splice(0))
    rmSync(dir, { recursive: true, force: true })
})

const SHIFT_FILES = [FACTORY_RUNTIME.shiftHeader, ...inTheFactory('nodes/launch/prompt.ts', 'core/session/handoff-fields.ts', 'core/decisions/card-decisions.ts')]

const RECORD_SCHEMAS: Readonly<Record<string, string | null>> = {
  'question': 'question',
  'answer': 'answer',
  'ladder-verdict': 'review-verdict',
  'ledger-row': 'ledger-row',
  'card': null,
  'handoff': null,
  'report': null,
  'brief': null,
  'bus-verdict': 'bus-review',
  'proofs': null,
  'task': null,
  'design': null,
  'implementation': null,
  'harness-report': null,
}

interface PinnedRole {
  accepts: string[]
  returns: string[]
  instruction: string[]
}

const PINNED: Readonly<Record<Role, PinnedRole>> = {
  launch: {
    accepts: ['card', 'handoff'],
    returns: ['report', 'handoff', 'question'],
    instruction: [
      ...SHIFT_FILES,
      ...inTheFactory('nodes/launch/launch-root.ts', 'nodes/launch/launch-starter.ts', 'nodes/launch/sandbox-contract.ts', 'nodes/launch/tree-pr-process.ts', 'nodes/launch/tree-pr.ts', 'nodes/launch/tree-pr-format.ts', 'ports/witnesses.ts'),
      '.claude/skills/probe/SKILL.md',
    ],
  },
  answer: {
    accepts: ['card', 'bus-verdict', 'answer', 'handoff'],
    returns: ['question', 'proofs', 'handoff'],
    instruction: [
      ...inTheFactory('nodes/answer/duties/prompt.ts', 'nodes/answer/duties/source.ts', 'nodes/answer/answer-prompts.ts', 'nodes/answer/finding-proofs.ts', 'ports/wide-vitest-guard.ts', 'core/decisions/card-decisions.ts', 'nodes/launch/tree-pr.ts', 'ports/witnesses.ts'),
      'src/ci-state.ts',
    ],
  },
  review: {
    accepts: ['card'],
    returns: ['bus-verdict'],
    instruction: ['.claude/agents/review.md', ...inTheFactory('nodes/review/review-prompt.ts', 'nodes/review/review-record.ts'), 'contract/contours/bus-review.schema.json', ...inTheFactory('nodes/review/review-depth.ts', 'nodes/review/reachability.ts', 'ci/card-runs.ts')],
  },
  ladder: {
    accepts: ['card', 'brief'],
    returns: ['brief', 'report', 'ladder-verdict'],
    instruction: [...SHIFT_FILES, ...inTheFactory('ladder/ladder.ts'), '.claude/agents/brief.md', '.claude/agents/scan.md', '.claude/agents/review.md'],
  },
  ghost: {
    accepts: ['brief'],
    returns: ['ledger-row', 'report'],
    instruction: ['.claude/skills/implement/SKILL.md', 'scripts/construct/implement.workflow'],
  },
  window: {
    accepts: ['handoff', 'report', 'question'],
    returns: ['answer', 'card', 'handoff'],
    instruction: ['architecture/window-core.md', ...inTheFactory('window/compact-start.ts', 'window/loop.ts', 'window/turn.ts', 'window/window-laws.ts')],
  },
}

function inTheFactory(...files: string[]): string[] {
  return files.map(file => `${FACTORY_ROOT}/${file}`)
}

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

async function specOfThe(role: Role, start: (client: ClientAdapter) => void | Promise<void>): Promise<SessionSpec> {
  const { client, specs } = recordingClient()
  await start(client)
  expect(specs.map(spec => spec.role)).toEqual([role])
  return specs[0]!
}

interface SeenStart {
  spec: SessionSpec
  ownTree: string
  writeOfPath?: Readonly<Record<string, RoleWrite>>
}

function rightsOf({ spec: { policy, cwd }, ownTree, writeOfPath = {} }: SeenStart): RoleRights {
  const { gateCommands: _gate, writePaths, writesTree, tools: _tools, ...rights } = policy
  const files = writePaths.map(file => writeOfPath[file]!)
  expect(writesTree).toBe(cwd === ownTree)
  return { ...rights, writes: writesTree ? ['tree', ...files] : files }
}

function sessionRightsOf(role: Role): SessionRights {
  const { writes: _writes, ...rights } = ROLE_CONTRACTS[role].rights
  return rights
}

function temporary(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'role-contract-'))
  temporaries.push(dir)
  return dir
}

async function reviewStart(): Promise<SeenStart> {
  const lease = { taskKey: 'review:1', queue: 'review' as const, cardId: CARD, pr: 1, head: 'a'.repeat(40), leaseGen: 1, actor: 'worker:review:w' }
  const { tree, verdictPath: _verdict, ...params } = reviewSession(claudeClient, '/repo', '/reviews', 'review-session', lease, fullReview('a fixed plan'), {})
  return { spec: await specOfThe('review', client => expect(() => sessionSpawner(client)(params)).toThrow(REFUSED)), ownTree: tree }
}

async function ghostStart(): Promise<SeenStart> {
  const task = { worktree: TREE, sessionId: 'ghost-session', approvedText: 'p', reportPath: '/r', stderrPath: '/e', card: { id: CARD } } as PreparedTask
  return { spec: await specOfThe('ghost', client => expect(() => sessionSpawner(client)(sessionParams(client, task, roleStampOf('ghost', factoryText)))).toThrow(REFUSED)), ownTree: TREE }
}

function starterPorts(client: ClientAdapter, contour: string): StarterPorts {
  const body = parkingFileText({ card: `#${CARD} a-card [implement/netwatch/M/${contour}/auto] · depends — · blocks —`, branch: `feat/card-${CARD}`, touches: ['scripts/x.ts'], continue: 'stop', who: 'shift', body: 'Do the card.' })
  return { client, read: () => body.replace(/^who: /m, 'tools: web\nwho: '), cut: () => TREE, base: () => 'b'.repeat(40), uuid: () => 'card-session', prompt: () => 'p' } as unknown as StarterPorts
}

const REFUSED_START = { kind: 'refused', denial: { detail: REFUSED } }

async function ladderStart(): Promise<SeenStart> {
  const steps: LadderSteps = { stepOf: () => ({ kind: 'review' }), tree: () => TREE, brief: () => '/brief.md', tasksFile: () => '/tasks.json', body: () => 'the step' }
  const spec = await specOfThe('ladder', (client) => {
    expect(new LadderCardStarter({ launchDir: '/launch', claude: 'client', treePr: 'tree-pr', repo: '/repo' }, starterPorts(client, 'ladder'), steps).start({ cardId: CARD, lane: 'lane-x' })).toMatchObject(REFUSED_START)
  })
  return { spec, ownTree: TREE }
}

async function launchStart(): Promise<SeenStart> {
  const spec = await specOfThe('launch', (client) => {
    expect(new ShiftCardStarter({ launchDir: '/launch', treePr: 'tree-pr' }, starterPorts(client, 'cheap'), {}).start({ cardId: CARD, lane: 'lane-x' })).toMatchObject(REFUSED_START)
  })
  return { spec, ownTree: TREE }
}

async function resumedLaunchStart(): Promise<SeenStart> {
  const busPath = path.join(temporary(), 'bus.db')
  const db = openBus(busPath)
  appendEvent(db, { ts: '2026-12-24T00:00:00.000Z', type: 'card.started', actor: 'worker:launch:1', cardId: CARD, pr: null, head: null, dedupeKey: `start:${CARD}`, payload: { session: 'card-session', worktree: TREE, branch: 'feat/a-card' }, legacy: false })
  db.close()
  const spec = await specOfThe('launch', client => expect(() => claudeResume(treePullRequestsOf(treePrBusOnFakeStore(DatabaseSync, Rejection)), client, busPath, {})(CARD, TREE, 'p')).toThrow(REFUSED))
  expect(spec.kind).toBe('resume')
  return { spec, ownTree: TREE }
}

async function answerStart(findingsToProve: string[]): Promise<SeenStart> {
  const [dir, worktree] = [temporary(), temporary()]
  const lease = { taskKey: `answer:${CARD}:1`, queue: 'answer' as const, cardId: CARD, pr: 1, head: 'a'.repeat(40), leaseGen: 1, actor: 'worker:answer:1' }
  const spec = await specOfThe('answer', async (client) => {
    const answerer = claudeAnswerer(dir, { client, cardText: () => 'the card', available: () => false, remoteHead: () => null, newSession: () => 'answer-session', now: Date.now, publish: () => {}, spawn: async () => 0 })
    await expect(answerer({ lease, source: { kind: 'changes', findings: findingsToProve, events: [], decisions: [] }, widened: null, card: { session: 'answer-session', worktree, branch: 'feat/a-card' }, findingsToProve })).rejects.toThrow(REFUSED)
  })
  return { spec, ownTree: worktree, writeOfPath: { [ownerQuestionPath(dir, 'answer-session', 1)]: 'question-file', [proofsPath(dir, 'answer-session', 1)]: 'proofs-file' } }
}

const STARTS: readonly { name: string, role: Role, see: () => Promise<SeenStart> }[] = [
  { name: 'launch', role: 'launch', see: launchStart },
  { name: 'resumed launch', role: 'launch', see: resumedLaunchStart },
  { name: 'answer', role: 'answer', see: () => answerStart(['a finding']) },
  { name: 'review', role: 'review', see: reviewStart },
  { name: 'ladder', role: 'ladder', see: ladderStart },
  { name: 'ghost', role: 'ghost', see: ghostStart },
]

async function withRights<T>(role: Role, rights: RoleRights, run: () => T | Promise<T>): Promise<T> {
  const contract = ROLE_CONTRACTS[role]
  const kept = contract.rights
  contract.rights = rights
  try {
    return await run()
  }
  finally {
    contract.rights = kept
  }
}

function otherRights({ form, profile, mcpOff, narrowedTools, userInstructions, resumable, secondClientProbe, writes }: RoleRights): RoleRights {
  return { form: form === 'card' ? 'headless' : 'card', profile: profile === 'sandboxed' ? 'client-default' : 'sandboxed', mcpOff: !mcpOff, narrowedTools: !narrowedTools, userInstructions: !userInstructions, resumable: !resumable, secondClientProbe: !secondClientProbe, writes }
}

function ghostArgs(policy: Partial<SessionPolicy>): string[] {
  const invocation = claudeClient.invocation({ kind: 'start', role: 'ghost', session: 's', cwd: TREE, prompt: 'p', addDirs: [], pick: { model: null }, policy: { ...policyOf('ghost'), ...policy } })
  if ('kind' in invocation)
    throw new Error(invocation.reason)
  return invocation.args
}

function wordsAddedBy(policy: Partial<SessionPolicy>, plain: Partial<SessionPolicy>): string[] {
  const without = ghostArgs(plain)
  return ghostArgs(policy).filter(word => !without.includes(word))
}

function mcpOffWords(): string[] {
  return wordsAddedBy({ mcpOff: true }, { mcpOff: false })
}

function sandboxWords(): string[] {
  return wordsAddedBy({ profile: 'sandboxed' }, { profile: 'client-default' })
}

function windowStart(): Pick<RoleRights, 'profile' | 'mcpOff'> {
  const args = windowCommand({}).split(' ')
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

  it('the policy of a session is built from the rights of its contract and the place it runs in', async () => {
    const files = { 'question-file': '/answer/question.md', 'proofs-file': '/answer/proofs.json' }
    const place = { gateCommands: ['pnpm run gate'], files, tools: ['skills' as const] }
    expect(policyOf('launch', place)).toEqual({ form: 'card', profile: 'sandboxed', writesTree: true, gateCommands: place.gateCommands, writePaths: [], mcpOff: true, narrowedTools: true, userInstructions: false, resumable: true, secondClientProbe: true, tools: ['skills'] })
    expect(policyOf('answer', place)).toEqual({ form: 'headless', profile: 'sandboxed', writesTree: true, gateCommands: place.gateCommands, writePaths: Object.values(files), mcpOff: true, narrowedTools: true, userInstructions: false, resumable: true, secondClientProbe: false, tools: ['skills'] })
    expect(policyOf('answer', { files: { 'question-file': files['question-file'] } })).toEqual({ ...sessionRightsOf('answer'), writesTree: true, gateCommands: [], writePaths: [files['question-file']] })
    for (const role of ROLES)
      expect(policyOf(role), role).toEqual({ ...sessionRightsOf(role), writesTree: role !== 'review', gateCommands: [], writePaths: [] })
    expect(policyOf('review', place)).toEqual({ ...sessionRightsOf('review'), writesTree: false, gateCommands: [], writePaths: [], tools: ['skills'] })

    const other: RoleRights = { ...otherRights(ROLE_CONTRACTS.review.rights), writes: ['tree', 'proofs-file'] }
    const { writes: _writes, ...otherSession } = other
    const changed = await withRights('review', other, () => policyOf('review', place))
    expect(changed).toEqual({ ...otherSession, writesTree: true, gateCommands: place.gateCommands, writePaths: [files['proofs-file']], tools: ['skills'] })
  })

  it('every start of a role takes the rights of its contract, and other rights in the contract reach the session', async () => {
    expect([...new Set(STARTS.map(start => start.role))].sort()).toEqual(ROLES.filter(role => role !== 'window').sort())
    for (const { name, role, see } of STARTS) {
      const { rights } = ROLE_CONTRACTS[role]
      expect(rightsOf(await see()), name).toEqual(rights)
      const other = otherRights(rights)
      expect(rightsOf(await withRights(role, other, see)), name).toEqual(other)
    }
  })

  it('a launch takes the tools its card names', async () => {
    expect((await launchStart()).spec.policy.tools).toEqual(['web'])
  })

  it('an answer with no finding to prove is given the question file and no proofs file', async () => {
    expect(rightsOf(await answerStart([])).writes).toEqual(['tree', 'question-file'])
  })

  it('the window is opened with the rights of its contract', () => {
    expect(mcpOffWords()).toHaveLength(1)
    expect(sandboxWords()).not.toEqual([])
    expect(ROLE_CONTRACTS.window.rights).toEqual({ ...sessionRightsOf('window'), ...windowStart(), writes: ['tree'] })
  })

  it('the window may resume in its turn form alone, and the turn differs from the window in nothing but its form, its profile and that right', () => {
    expect(ROLE_CONTRACTS.window.rights.resumable).toBe(false)
    expect(WINDOW_TURN_RIGHTS).toEqual({ ...ROLE_CONTRACTS.window.rights, form: 'turn', profile: 'sandboxed', resumable: true })
    expect(windowTurnPolicy()).toEqual({ ...policyOf('window'), form: 'turn', profile: 'sandboxed', resumable: true })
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

  it('every question kind is decided by the owner or by exactly one role', () => {
    for (const [kind, decider] of Object.entries(QUESTION_KINDS) as [QuestionKind, QuestionDecider][]) {
      const roles = [...ROLES.filter(role => mayDecide(role, kind)), ...SUBAGENTS.filter(subagent => SUBAGENT_CONTRACTS[subagent].decides.includes(kind))]
      expect([...(decider === 'owner' ? ['owner'] : []), ...roles], kind).toHaveLength(1)
    }
  })

  it('the schema lists every question kind and no other', () => {
    expect(ROLE_SCHEMA.properties!.decides!.items!.enum).toEqual(Object.keys(QUESTION_KINDS))
  })

  it('the instruction of a role is exactly the files whose text the code gives it', () => {
    for (const role of ROLES)
      expect(ROLE_CONTRACTS[role].instruction, role).toEqual(PINNED[role].instruction)
  })

  it('a role accepts and returns exactly the records pinned for it', () => {
    for (const role of ROLES) {
      expect(ROLE_CONTRACTS[role].accepts.map(record => record.name), role).toEqual(PINNED[role].accepts)
      expect(ROLE_CONTRACTS[role].returns.map(record => record.name), role).toEqual(PINNED[role].returns)
    }
  })

  it('a record carries the schema pinned for its name', () => {
    for (const role of ROLES) {
      for (const record of [...ROLE_CONTRACTS[role].accepts, ...ROLE_CONTRACTS[role].returns])
        expect(record.schema, `${role}: ${record.name}`).toBe(RECORD_SCHEMAS[record.name])
    }
  })

  it('every file of an instruction is in the repository', () => {
    const files = ROLES.flatMap(role => ROLE_CONTRACTS[role].instruction)
    expect(files.filter(file => !existsSync(path.join(REPO_ROOT, file)))).toEqual([])
    for (const role of ROLES)
      expect(instructionShaOf(role, file => readFileSync(path.join(REPO_ROOT, file), 'utf8')), role).toMatch(/^[0-9a-f]{64}$/)
  })

  it('a stamp names the role, the version of its contract and the hash of its instruction in the repository', () => {
    for (const role of ROLES)
      expect(roleStampOf(role, factoryText), role).toEqual({ role, role_version: ROLE_CONTRACTS[role].version, instruction_sha: instructionShaOf(role, file => readFileSync(path.join(REPO_ROOT, file), 'utf8')) })
  })

  it('a stamp whose instruction cannot be read names the reason and keeps the version', () => {
    for (const role of ROLES) {
      const [missing] = ROLE_CONTRACTS[role].instruction
      const versioned = { role, role_version: ROLE_CONTRACTS[role].version }
      expect(roleStampOf(role, () => null), role).toEqual({ ...versioned, instruction_unread: `the instruction of the role ${role} is missing its file ${missing}` })
      expect(roleStampOf(role, () => {
        throw new Error('the disk refused the read')
      }), role).toEqual({ ...versioned, instruction_unread: 'the disk refused the read' })
    }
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

const AGENTS_DIR = '.claude/agents'
const AGENT_FILE_SUFFIX = '.md'

const PINNED_SUBAGENTS: Readonly<Record<Subagent, { accepts: string[], returns: string[], writes: string[] }>> = {
  architect: { accepts: ['task', 'implementation', 'harness-report'], returns: ['design'], writes: [] },
  brief: { accepts: ['card'], returns: ['brief'], writes: ['tree', 'scratch'] },
  harness: { accepts: ['task', 'implementation'], returns: ['harness-report'], writes: ['scratch'] },
  implementer: { accepts: ['task', 'design', 'harness-report'], returns: ['implementation'], writes: ['tree'] },
  review: { accepts: ['brief'], returns: ['report', 'ladder-verdict'], writes: ['scratch'] },
  scan: { accepts: ['task'], returns: ['report'], writes: ['scratch'] },
}

function agentText(subagent: Subagent): string {
  return readFileSync(path.join(REPO_ROOT, AGENTS_DIR, `${subagent}${AGENT_FILE_SUFFIX}`), 'utf8')
}

function headerField(text: string, field: string): string | null {
  const line = text.split('---\n')[1]!.split('\n').find(each => each.startsWith(`${field}:`))
  return line === undefined ? null : line.slice(field.length + 1).trim()
}

function toolsIn(text: string, field: string): string[] | null {
  return headerField(text, field)?.split(',').map(tool => tool.trim()) ?? null
}

describe('the contract of a subagent', () => {
  it('every agent file has a contract and every subagent contract has an agent file', () => {
    const files = readdirSync(path.join(REPO_ROOT, AGENTS_DIR)).filter(file => file.endsWith(AGENT_FILE_SUFFIX))
    expect([...SUBAGENTS].sort()).toEqual(files.map(file => file.slice(0, -AGENT_FILE_SUFFIX.length)).sort())
    for (const subagent of SUBAGENTS) {
      expect(headerField(agentText(subagent), 'name'), subagent).toBe(subagent)
      expect(SUBAGENT_CONTRACTS[subagent].instruction, subagent).toEqual([`${AGENTS_DIR}/${subagent}${AGENT_FILE_SUFFIX}`])
    }
  })

  it('the rights of a subagent contract are the tools its agent file gives', () => {
    for (const subagent of SUBAGENTS) {
      const { tools, disallowedTools } = SUBAGENT_CONTRACTS[subagent].rights
      const text = agentText(subagent)
      expect({ tools, disallowedTools }, subagent).toEqual({ tools: toolsIn(text, 'tools'), disallowedTools: toolsIn(text, 'disallowedTools') ?? [] })
    }
  })

  it('a subagent contract has the form the schema accepts, and rights of neither form are refused', () => {
    for (const subagent of SUBAGENTS) {
      expect(violations(SUBAGENT_CONTRACTS[subagent], ROLE_SCHEMA), subagent).toEqual([])
      expect(SUBAGENT_CONTRACTS[subagent], subagent).toMatchObject({ contract: 1, version: 1, decides: [] })
    }
    const { scan } = SUBAGENT_CONTRACTS
    const { tools: _tools, ...withoutTools } = scan.rights
    for (const rights of [withoutTools, { ...scan.rights, writes: ['question-file'] }, { ...scan.rights, mcpOff: true }])
      expect(violations({ ...scan, rights }, ROLE_SCHEMA)).toEqual(['rights: matches none of 2 alternatives'])
  })

  it('a subagent accepts, returns and writes exactly what is pinned for it', () => {
    for (const subagent of SUBAGENTS) {
      const { accepts, returns, rights } = SUBAGENT_CONTRACTS[subagent]
      expect({ accepts: accepts.map(record => record.name), returns: returns.map(record => record.name), writes: rights.writes }, subagent).toEqual(PINNED_SUBAGENTS[subagent])
      for (const record of [...accepts, ...returns])
        expect(record.schema, `${subagent}: ${record.name}`).toBe(RECORD_SCHEMAS[record.name])
    }
  })

  it('a started subagent is stamped from its file under the given root, and a file that is not there is named', () => {
    const root = temporary()
    const file = `${AGENTS_DIR}/scan${AGENT_FILE_SUFFIX}`
    expect(startedSubagentStampOf('scan', textUnder(root))).toEqual({ role_version: 1, instruction_unread: `the instruction of the subagent scan is missing its file ${file}` })
    mkdirSync(path.join(root, AGENTS_DIR), { recursive: true })
    writeFileSync(path.join(root, file), 'one')
    const sha = subagentInstructionShaOf('scan', readFrom({ [file]: 'one' }))
    expect(startedSubagentStampOf('scan', textUnder(root))).toEqual({ role_version: 1, instruction_sha: sha })
    expect(subagentInstructionShaOf('scan', readFrom({ [file]: 'two' }))).not.toBe(sha)
  })

  it('an ended subagent is stamped with its version alone, and a name with no contract has no stamp', () => {
    expect(endedSubagentStampOf('scan')).toEqual({ role_version: 1 })
    for (const name of ['Explore', 'launch', 'toString']) {
      expect(startedSubagentStampOf(name, factoryText), name).toBeNull()
      expect(endedSubagentStampOf(name), name).toBeNull()
    }
  })
})
