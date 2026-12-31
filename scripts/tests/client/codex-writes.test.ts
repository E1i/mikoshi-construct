import type { AnswerRun } from '../../nodes/answer/duties/index.js'
import type { DetachedSpawn, StarterPorts } from '../../nodes/launch/launch-starter.js'
import type { Invocation, Role, SessionPolicy, SessionSpec } from '../../ports/client/contract.js'
import type { FenceSpec } from '../../ports/fence/fence-run.js'
import type { SpawnSessionParams } from '../../ports/session.js'
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parkingFileText } from '../../../src/card/parking.js'
import { claudeAnswerer } from '../../nodes/answer/answerer.js'
import { ShiftCardStarter } from '../../nodes/launch/launch-starter.js'
import { fullReview } from '../../nodes/review/review-depth.js'
import { ReviewTrees } from '../../nodes/review/review-trees.js'
import { claudeReviewer, lastMessageVerdictLine, ReviewFailed } from '../../nodes/review/reviewer.js'
import { policyOf } from '../../policy/role-contract.js'
import { codexAdapter } from '../../ports/client/codex/adapter.js'
import { isVariableOfAnyClient } from '../../ports/client/index.js'
import { CLIENTS_FILE_NAME } from '../../ports/machine-client-file.js'
import { MACHINE_DIR_NAME_VARIABLE } from '../../ports/machine-limit-file.js'
import { clientInvocation } from '../../ports/session.js'
import { sessionFence } from '../../ports/shift-settings.js'
import { sha } from '../bus/github-fake.js'
import { reviewStartOnTheFake } from '../bus/review-detection.js'

const CARD = 3547
const SESSION = 'sess-3547'
const PROMPT = 'do the card'
const GATE = 'pnpm typecheck'
const WRITING = ['exec', '--json', '--skip-git-repo-check', '--dangerously-bypass-approvals-and-sandbox', '-C']
const RECORDED_WRITE = path.join(import.meta.dirname, 'fixtures', 'codex-write.jsonl')

let root = ''
let tree = ''
let home = ''

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  root = realpathSync(mkdtempSync(path.join(tmpdir(), 'codex-writes-')))
  tree = path.join(root, `mc-${CARD}`)
  home = path.join(root, 'home', '.codex')
  mkdirSync(home, { recursive: true })
  execFileSync('git', ['init', '-q', tree])
  identified(tree)
  const bin = path.join(root, 'bin')
  mkdirSync(bin)
  writeFileSync(path.join(bin, codexAdapter.id), '#!/bin/sh\n')
  chmodSync(path.join(bin, codexAdapter.id), 0o755)
  for (const variable of Object.keys(process.env).filter(isVariableOfAnyClient))
    vi.stubEnv(variable, undefined)
  vi.stubEnv(MACHINE_DIR_NAME_VARIABLE, path.join(root, 'machine'))
  vi.stubEnv('HOME', path.join(root, 'home'))
  vi.stubEnv('PATH', `${bin}${path.delimiter}${process.env.PATH}`)
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  rmSync(root, { recursive: true, force: true })
})

function identified(repository: string): void {
  execFileSync('git', ['-C', repository, 'config', 'user.name', 'Codex'])
  execFileSync('git', ['-C', repository, 'config', 'user.email', 'codex@example.invalid'])
}

function aSpec(role: Role, over: Partial<SessionPolicy> = {}, rest: Partial<SessionSpec> = {}): SessionSpec {
  return { kind: 'start', role, session: SESSION, cwd: tree, prompt: PROMPT, addDirs: [], pick: { model: null }, policy: { ...policyOf(role, { gateCommands: [GATE] }), ...over }, ...rest }
}

function invoked(spec: SessionSpec): Invocation {
  const invocation = codexAdapter.invocation(spec)
  if ('kind' in invocation)
    throw new Error(invocation.reason)
  return invocation
}

function refusalOf(spec: SessionSpec): string {
  const invocation = codexAdapter.invocation(spec)
  return 'kind' in invocation ? invocation.reason : 'not refused'
}

function fenceSpecIn(argv: readonly string[]): FenceSpec {
  return JSON.parse(argv.at(-1)!) as FenceSpec
}

function machineFileNaming(clientHome: string): void {
  mkdirSync(path.join(root, 'machine'), { recursive: true })
  writeFileSync(path.join(root, 'machine', CLIENTS_FILE_NAME), JSON.stringify({ [codexAdapter.id]: { home: clientHome } }))
}

describe('a session of launch or answer writes only inside our fence', () => {
  it.each(['launch', 'answer'] as const)('%s gets the writing command, its home and its one host', (role) => {
    const spec = aSpec(role)
    expect(codexAdapter.confinement(spec.policy)).toBe('fence')
    expect(invoked(spec)).toEqual({ command: codexAdapter.id, args: [...WRITING, tree, PROMPT], env: { CODEX_HOME: home }, stdin: null, fenceNeeds: { home, hosts: ['chatgpt.com'] } })
  })

  it('a picked model stands before the prompt', () => {
    expect(invoked(aSpec('launch', {}, { pick: { model: 'some-model' } })).args).toEqual([...WRITING, tree, '-m', 'some-model', PROMPT])
  })

  it('a start that wraps it in no fence starts nothing', () => {
    expect(() => clientInvocation(codexAdapter, aSpec('launch'))).toThrow('wraps it in no fence')
  })

  it('the command allowlist is met by the fence only, and the guarantee stays false', () => {
    expect(codexAdapter.capabilities.guarantees.allowlist).toBe(false)
    expect(refusalOf(aSpec('launch', { writesTree: false }))).toContain('allowlist')
  })

  it('a review keeps the read-only sandbox of the client', () => {
    const spec = aSpec('review')
    expect(codexAdapter.confinement(spec.policy)).toBe('own')
    expect(clientInvocation(codexAdapter, spec).args).toEqual(['exec', '--json', '-s', 'read-only', '-C', tree, PROMPT])
  })
})

describe('what the client cannot keep is refused by name', () => {
  it('a window, the ladder, a ghost and narrowed tools', () => {
    expect(refusalOf(aSpec('window'))).toContain('opens no interactive window')
    expect(refusalOf(aSpec('ladder'))).toContain('the session of the role ladder writes its tree under the profile client-default')
    expect(refusalOf(aSpec('ghost'))).toContain('the session of the role ghost')
    expect(refusalOf(aSpec('launch', { tools: ['web'] }))).toContain('toolNarrowing')
    expect(refusalOf(aSpec('answer', {}, { pick: { model: null, effort: 'high' } }))).toContain('the effort high')
  })

  it.each([
    '[mcp_servers.construct]\ncommand = "x"\n',
    'model = "m"\nmcp_servers = { construct = { command = "x" } }\n',
    '[profiles.p.mcp_servers.construct]\n',
  ])('a config that names a server refuses MCP off: %j', (config) => {
    writeFileSync(path.join(home, 'config.toml'), config)
    expect(refusalOf(aSpec('launch'))).toContain(path.join(home, 'config.toml'))
    expect(invoked(aSpec('launch', { mcpOff: false })).command).toBe(codexAdapter.id)
  })

  it('a config that cannot be read refuses MCP off, and one that names no server does not', () => {
    writeFileSync(path.join(home, 'config.toml'), 'model = "m"\n  # [mcp_servers.old]\n')
    expect(refusalOf(aSpec('launch'))).toBe('not refused')
    rmSync(path.join(home, 'config.toml'))
    mkdirSync(path.join(home, 'config.toml'))
    expect(refusalOf(aSpec('launch'))).toContain('cannot be read')
  })
})

describe('the home folder of the client', () => {
  it('is the one of the environment, then of the machine file, then the default', () => {
    expect(invoked(aSpec('launch')).fenceNeeds?.home).toBe(home)
    machineFileNaming('/machine/codex-home')
    expect(invoked(aSpec('launch'))).toMatchObject({ env: { CODEX_HOME: '/machine/codex-home' }, fenceNeeds: { home: '/machine/codex-home' } })
    vi.stubEnv('CODEX_HOME', '/named/codex-home')
    expect(invoked(aSpec('launch'))).toMatchObject({ env: { CODEX_HOME: '/named/codex-home' }, fenceNeeds: { home: '/named/codex-home' } })
  })

  it('a malformed machine file and a home that is not absolute are refused, and the measure says the same', () => {
    machineFileNaming('codex-home')
    const refusal = refusalOf(aSpec('launch'))
    expect(refusal).toContain(CLIENTS_FILE_NAME)
    expect(codexAdapter.measure({ session: SESSION, cwd: tree, env: process.env }).context).toEqual({ unmeasured: refusal })
    vi.stubEnv('CODEX_HOME', 'codex-home')
    expect(refusalOf(aSpec('launch'))).toContain('not an absolute folder')
  })

  it('no home at all is refused', () => {
    vi.stubEnv('HOME', undefined)
    expect(refusalOf(aSpec('launch'))).toContain('no home folder')
  })
})

describe('the start sites', () => {
  it('launch wraps the client in the fence with no input and the home in its environment', () => {
    const spawned: DetachedSpawn[] = []
    const text = parkingFileText({ card: `#${CARD} a-card [implement/construct/S/cheap/auto] · depends — · blocks —`, branch: 'feat/a-card', touches: ['scripts/x.ts'], continue: 'stop', who: 'shift', body: 'unused' })
    const ports: Partial<StarterPorts> = { client: codexAdapter, fence: sessionFence(), read: () => text, cut: () => tree, base: () => sha('b'), spawnDetached: (run) => {
      spawned.push(run)
      return 4242
    }, pgidOf: pid => pid, kill: () => {}, uuid: () => SESSION, envOf: () => ({}), prompt: () => PROMPT, cardSessions: () => [] }
    const start = new ShiftCardStarter({ launchDir: path.join(root, 'launch'), treePr: 'true' }, ports as StarterPorts, {}).start({ cardId: CARD, lane: null })
    expect(start.kind).toBe('started')
    const [run] = spawned
    expect(run!.args[1]).toContain('</dev/null "$@"')
    expect(run!.env.CODEX_HOME).toBe(home)
    expect(fenceSpecIn(run!.args)).toMatchObject({ clientHome: home, args: [...WRITING, tree, PROMPT], policy: { treeWritable: true, hosts: expect.arrayContaining(['chatgpt.com']) as unknown } })
  })

  async function answeredWith(stream: string): Promise<{ runs: AnswerRun[], published: number, gateDecision: unknown }> {
    writeFileSync(path.join(tree, 'construct.json'), `${JSON.stringify({ harness: { command: GATE }, shift: { prepush: [GATE] } })}\n`)
    const runs: AnswerRun[] = []
    let published = 0
    const answerer = claudeAnswerer(path.join(root, 'answers'), { client: codexAdapter, cardText: () => null, available: card => codexAdapter.transcripts.exists({ session: card.session, cwd: card.worktree, env: {} }), remoteHead: () => null, newSession: () => SESSION, now: Date.now, publish: () => {
      published += 1
    }, spawn: async (run) => {
      runs.push(run)
      writeFileSync(run.stdoutPath, stream)
      stream.split('\n').forEach(line => run.onLine?.(line))
      return 0
    } })
    const lease = { taskKey: `answer:${CARD}:1`, queue: 'answer' as const, cardId: CARD, pr: 1, head: sha('a'), leaseGen: 1, actor: 'worker:answer:1' }
    const answered = await answerer({ lease, source: { kind: 'changes', findings: [], events: [], decisions: [] }, widened: null, card: { session: 'an-earlier-session', worktree: tree, branch: 'feat/a-card' } })
    return { runs, published, gateDecision: answered.gateDecision }
  }

  function gateRun(exitCode: number): string {
    const recorded = readFileSync(RECORDED_WRITE, 'utf8').replaceAll('git status --short', GATE)
    return exitCode === 0 ? recorded : recorded.replaceAll('Operation not permitted', 'No such file or directory').replace(/("item_2".*"exit_code":)0/, `$1${exitCode}`)
  }

  it('answer starts a fresh session in the fence, reads the gate it ran from the stream and publishes', async () => {
    const { runs, published, gateDecision } = await answeredWith(gateRun(0))
    expect(fenceSpecIn(runs[0]!.argv).args.slice(0, WRITING.length)).toEqual(WRITING)
    expect(fenceSpecIn(runs[0]!.argv).args).not.toContain('resume')
    expect({ gateDecision, published }).toEqual({ gateDecision: 'green', published: 1 })
  })

  it('a red gate and a gate that never ran are read as such', async () => {
    expect((await answeredWith(gateRun(1))).gateDecision).toBe('red')
    expect(await answeredWith(readFileSync(RECORDED_WRITE, 'utf8'))).toMatchObject({ gateDecision: null, published: 0 })
  })

  async function reviewedWith(lastMessage: string): Promise<{ asked: SpawnSessionParams, review: unknown }> {
    const asked: SpawnSessionParams[] = []
    const reviews = path.join(root, 'reviews')
    const trees = new ReviewTrees('/repo', reviews, { git: (_cwd, args) => {
      if (args.includes('add'))
        mkdirSync(args.find(word => word.startsWith(reviews))!, { recursive: true })
    }, worktrees: () => [], prepare: () => {}, state: () => ({ head: sha('a'), status: [] }) })
    const lease = { taskKey: `review:${CARD}:1:${sha('a')}`, queue: 'review' as const, cardId: CARD, pr: 1, head: sha('a'), leaseGen: 1, actor: 'worker:review:1' }
    const reviewer = claudeReviewer(codexAdapter, trees, { ...reviewStartOnTheFake(), env: { PATH: process.env.PATH }, gate: { start: async () => true, release: () => {} }, keep: () => true, joinWorkers: () => 1, leaveWorkers: () => {} }, async (params) => {
      asked.push(params)
      const message = { type: 'item.completed', item: { id: 'item_0', type: 'agent_message', text: lastMessage } }
      writeFileSync(params.stdoutPath, `${[{ type: 'thread.started', thread_id: 't' }, message, { type: 'turn.completed' }].map(line => JSON.stringify(line)).join('\n')}\n`)
      return 0
    })
    const review = await reviewer(lease, fullReview('a fixed plan'))
    return { asked: asked[0]!, review }
  }

  it.each([
    ['bare', '{"verdict":"changes","findings":["a.ts:1 x"]}'],
    ['in a code block', '```json\n{"verdict":"changes","findings":["a.ts:1 x"]}\n```'],
  ])('review runs read-only in its tree, and its verdict is the last message, %s', async (_form, message) => {
    const { asked, review } = await reviewedWith(message)
    expect(review).toMatchObject({ verdict: 'changes', findings: ['a.ts:1 x'] })
    const reviewTree = path.join(root, 'reviews', asked.sessionId)
    expect(asked.prompt.endsWith(lastMessageVerdictLine(`${reviewTree}.verdict.json`))).toBe(true)
    expect(asked.fence).toBeUndefined()
    const spec: SessionSpec = { kind: 'start', role: 'review', session: asked.sessionId, cwd: asked.cwd, prompt: PROMPT, addDirs: asked.addDirs ?? [], pick: { model: null }, policy: asked.policy }
    expect(clientInvocation(codexAdapter, spec).args).toEqual(['exec', '--json', '-s', 'read-only', '-C', reviewTree, PROMPT])
  })

  it('a review with no verdict in its last message has failed', async () => {
    await expect(reviewedWith('I found nothing.')).rejects.toThrow(ReviewFailed)
  })
})

describe('a recorded session that wrote', () => {
  it('ran commands only: what it wrote is read from the tree and not from the stream', () => {
    const reading = codexAdapter.reading({ session: SESSION, cwd: tree, stdoutPath: RECORDED_WRITE, stderrPath: null, exitCode: 0 })
    expect(reading).toMatchObject({ end: 'completed', usageLimit: { kind: 'not-reached' }, resultText: expect.stringContaining('answer.txt') as string })
    expect(reading.toolUses.map(use => use.kind)).toEqual(['exec', 'exec'])
  })

  it('a streamed command is read without the shell around it', () => {
    const commands = readFileSync(RECORDED_WRITE, 'utf8').split('\n').map(line => codexAdapter.streamedCommand!(line)).filter(command => command !== null)
    expect(commands.map(({ id, command, ended }) => [id, command, ended?.failed ?? null])).toEqual([
      ['item_1', 'printf \'ok\' > answer.txt', null],
      ['item_1', 'printf \'ok\' > answer.txt', false],
      ['item_2', 'git status --short', null],
      ['item_2', 'git status --short', false],
    ])
  })

  it.each([
    ['/bin/bash -lc pwd', 'pwd'],
    ['/bin/zsh -lc "echo \\"a\\" \\$HOME"', 'echo "a" $HOME'],
    ['/bin/zsh -lc \'echo \'"\'"\'a\'"\'"', 'echo \'a\''],
    ['/bin/zsh -lc one two', '/bin/zsh -lc one two'],
    ['git status', 'git status'],
  ])('%s is %s', (command, asked) => {
    expect(codexAdapter.streamedCommand!(JSON.stringify({ type: 'item.started', item: { id: 'i', type: 'command_execution', command } }))?.command).toBe(asked)
  })
})
