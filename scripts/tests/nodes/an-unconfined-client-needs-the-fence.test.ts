import type { TreePullRequests } from '../../core/repositories/tree-pull-request-repository.js'
import type { Answerer } from '../../nodes/answer/answerer-contract.js'
import type { AnswerRun } from '../../nodes/answer/duties/index.js'
import type { CardStarter } from '../../nodes/launch/launch-executor.js'
import type { DetachedSpawn, StarterPorts } from '../../nodes/launch/launch-starter.js'
import type { Reviewer } from '../../nodes/review/reviewer.js'
import type { ClientAdapter, Role } from '../../ports/client/contract.js'
import type { FenceSpec } from '../../ports/fence/fence-run.js'
import type { IsolationFacts, IsolationReader } from '../../ports/isolation.js'
import type { SpawnSessionParams } from '../../ports/session.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parkingFileText } from '../../../src/card/parking.js'
import { textSha } from '../../../src/card/text-sha.js'
import { readAttachRecord } from '../../../src/commands/attach/record.js'
import { CARD_ADMITTED, CARD_STARTED, CARD_STOPPED, POLICY_DENIED, QUESTION_AGENT, REVIEW_RECORDED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { claudeAnswerer } from '../../nodes/answer/answerer.js'
import { LaunchExecutor } from '../../nodes/launch/launch-executor.js'
import { ShiftCardStarter } from '../../nodes/launch/launch-starter.js'
import { claudeResume } from '../../nodes/launch/tree-pr-process.js'
import { fullReview } from '../../nodes/review/review-depth.js'
import { ReviewExecutor } from '../../nodes/review/review-executor.js'
import { ReviewTrees } from '../../nodes/review/review-trees.js'
import { decisionsOnTheCard } from '../../nodes/review/review-worker.js'
import { claudeReviewer } from '../../nodes/review/reviewer.js'
import { policyOf } from '../../policy/role-contract.js'
import { InMemoryPrograms } from '../../ports/child-process.js'
import { codexAdapter } from '../../ports/client/codex/adapter.js'
import { DISK_FLOOR_BYTES } from '../../ports/disk.js'
import { FENCE_MECHANISM, runtimeIsolation } from '../../ports/isolation.js'
import { clientInvocation, spawnSession } from '../../ports/session.js'
import { sessionFence } from '../../ports/shift-settings.js'
import { requiredCheckOf } from '../../ports/snapshot.js'
import { shellWord } from '../../ports/tree-publish.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { AnswerExecutorOnTheFake as AnswerExecutor } from '../bus/answer-detection.js'
import { busOnFakeStore, reviewExecutorBusOnFakeStore, ReviewWorkerOnFakeStore } from '../bus/bus-fake.js'
import { sha } from '../bus/github-fake.js'
import { BUS_CONTRACT, cardTransitionsOnTheFake, eventsOf, LAUNCH_BUS, mergeBench, taskState } from '../bus/merge-bench.js'
import { detectReview, reviewStartOnTheFake } from '../bus/review-detection.js'
import { claudeClient } from '../client/claude-client.js'

const { appendEvent, leaseNext, queueTask } = busOnFakeStore(DatabaseSync, Rejection)
const REVIEW = { rejection: Rejection, bus: reviewExecutorBusOnFakeStore(Rejection, BUS_CONTRACT), executor: ReviewExecutor, cards: cardTransitionsOnTheFake(), pullRequests, requiredCheck: () => requiredCheckOf(readAttachRecord), decisionsOnTheCard, textSha }

const CARD = 3546
const PR = 2946
const SESSION = 'sess-3546'
const SANDBOX_OFF = '--dangerously-bypass-approvals-and-sandbox'
const PROMPT = 'do \'the\' card'
const MACHINE: IsolationFacts = { managed: null, flag: null, local: null, project: null, user: { sandbox: { enabled: true, allowUnsandboxedCommands: false } }, platform: 'darwin', sandboxExec: true, bwrap: false, socat: false, command: [] }
const NO_FENCE: IsolationFacts = { ...MACHINE, sandboxExec: false }

let root = ''
let tree = ''
let program = ''
const benches: MergeBench[] = []

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  root = realpathSync(mkdtempSync(path.join(tmpdir(), 'needs-the-fence-')))
  tree = path.join(root, `mc-${CARD}`)
  program = path.join(root, 'unconfined')
  mkdirSync(tree)
  executable(program, '#!/bin/sh\n')
  execFileSync('git', ['init', '-q', tree])
  execFileSync('git', ['-C', tree, 'config', 'user.name', 'Fence'])
  execFileSync('git', ['-C', tree, 'config', 'user.email', 'fence@example.invalid'])
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const made of benches.splice(0))
    made.close()
  rmSync(root, { recursive: true, force: true })
})

function executable(file: string, text: string): void {
  writeFileSync(file, text)
  chmodSync(file, 0o755)
}

const unconfined: ClientAdapter = {
  ...codexAdapter,
  id: 'unconfined',
  confinement: () => 'fence',
  invocation: spec => ({ command: program, args: [SANDBOX_OFF, spec.prompt], env: {}, stdin: null, fenceNeeds: { home: path.join(root, 'home'), hosts: [] } }),
}

function isolationOf(client: ClientAdapter, role: Role, machine: IsolationFacts): IsolationReader {
  return () => runtimeIsolation(machine, client.confinement(policyOf(role)))
}

function bench(detect?: Parameters<typeof mergeBench>[1]): MergeBench {
  const made = mergeBench(undefined, detect)
  benches.push(made)
  return made
}

function written(made: MergeBench, type: Parameters<typeof appendEvent>[1]['type'], payload: Record<string, unknown>): number {
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type, actor: 'worker:launch:1', cardId: CARD, pr: null, head: null, dedupeKey: `${type}:${CARD}`, payload, legacy: false })
  return Number((made.db.prepare('SELECT max(id) AS id FROM events WHERE type = ?').get(type) as { id: number }).id)
}

interface Refused { made: MergeBench, step: unknown, taskKey: string, sessions: number }

function launched(client: ClientAdapter, machine: IsolationFacts): Refused {
  const made = bench()
  written(made, CARD_ADMITTED, { lane: 'lane-1', decision: 'auto', contour: 'cheap', depends: [], admission: 'admission-1' })
  made.tick()
  const lease = leaseNext(made.db, pullRequests(made.db), made.clock.now().toISOString(), 'launch', 'worker:launch:1')!
  const start = vi.fn<CardStarter['start']>(() => ({ kind: 'started', card: { session: SESSION, worktree: tree, branch: 'feat/a-card', base: sha('f'), pid: 4242, pgid: 4242 } }))
  const executor = new LaunchExecutor({ launches: LAUNCH_BUS.launches(made.db), env: {}, cards: cardTransitionsOnTheFake(), silentMs: SILENT_MS, starter: { start, stop: () => {} }, clock: made.clock.now, disk: () => ({ bavail: 1, bsize: DISK_FLOOR_BYTES }), isolation: isolationOf(client, 'launch', machine) })
  return { made, step: executor.launch(lease), taskKey: lease.taskKey, sessions: start.mock.calls.length }
}

async function answered(client: ClientAdapter, machine: IsolationFacts): Promise<Refused> {
  const made = bench()
  written(made, CARD_STARTED, { session: SESSION, worktree: tree, branch: 'feat/a-card', base: sha('1') })
  const stop = written(made, CARD_STOPPED, { reason: QUESTION_AGENT, detail: 'which name to keep' })
  queueTask(made.db, made.clock.now().toISOString(), { queue: 'answer', cardId: CARD, stop })
  const lease = leaseNext(made.db, pullRequests(made.db), made.clock.now().toISOString(), 'answer', 'worker:answer:1')!
  const answerer = vi.fn<Answerer>(async () => ({ session: SESSION, resumed: true, before: sha('a'), after: sha('b'), owner: null }))
  const trees = { home: root, exists: existsSync, branchOf: () => 'feat/a-card', recreate: () => {}, bringTo: () => {} }
  const executor = new AnswerExecutor({ silentMs: SILENT_MS, db: made.db, cards: cardTransitionsOnTheFake(), answerer, ownerMerges: () => '', clock: made.clock.now, trees, dirty: () => false, liveSession: () => null, isolation: isolationOf(client, 'answer', machine) })
  return { made, step: await executor.answer(lease), taskKey: lease.taskKey, sessions: answerer.mock.calls.length }
}

async function reviewed(client: ClientAdapter, machine: IsolationFacts): Promise<Refused> {
  const made = bench(detectReview)
  made.gitHub.open({ number: PR })
  made.tick()
  const taskKey = (made.db.prepare(`SELECT task_key FROM tasks WHERE queue = 'review'`).get() as { task_key: string }).task_key
  const reviewer = vi.fn<Reviewer>(async () => ({ verdict: 'pass', findings: [], session: SESSION }))
  const worker = new ReviewWorkerOnFakeStore(REVIEW, { silentMs: SILENT_MS, isolation: isolationOf(client, 'review', machine), db: made.db, gitHub: made.gitHub.client, publish: () => {}, reviewer, plan: () => fullReview('a fixed plan'), clock: made.clock.now, session: 'worker-1' })
  return { made, step: await worker.step(), taskKey, sessions: reviewer.mock.calls.length }
}

const NODES = [
  { node: 'launch', run: async (client: ClientAdapter, machine: IsolationFacts) => launched(client, machine) },
  { node: 'answer', run: answered },
  { node: 'review', run: reviewed },
] as const

describe('a node on a machine with no fence', () => {
  it.each(NODES)('$node refuses a client with no confinement with no_isolation, starts nothing and counts no failure', async ({ run }) => {
    const { made, step, taskKey, sessions } = await run(unconfined, NO_FENCE)
    expect(step).toMatchObject({ kind: 'denied', denial: { kind: 'technical', reason: 'no_isolation', detail: expect.stringContaining(FENCE_MECHANISM) as unknown }, next: 'queued' })
    expect(sessions).toBe(0)
    expect(eventsOf(made.db, POLICY_DENIED)).toMatchObject([{ kind: 'technical', reason: 'no_isolation' }])
    expect(taskState(made.db, taskKey)).toMatchObject({ state: 'queued', failures: 0 })
  })

  it.each(NODES)('$node starts the same client where the fence stands', async ({ run }) => {
    expect((await run(unconfined, MACHINE)).sessions).toBe(1)
  })

  it('a client that confines itself is read by its own settings, and answer refuses it on a machine with no sandbox', async () => {
    const { made, step, taskKey, sessions } = await answered(claudeClient, NO_FENCE)
    expect(step).toMatchObject({ kind: 'denied', denial: { reason: 'no_isolation', detail: expect.stringContaining('the macOS sandbox cannot start') as unknown } })
    expect(sessions).toBe(0)
    expect(taskState(made.db, taskKey)).toMatchObject({ state: 'queued', failures: 0 })
  })

  it('the recorded start and the recorded review name our mechanism in isolationGaps and carry no new key', async () => {
    const launch = launched(unconfined, MACHINE)
    const review = await reviewed(unconfined, MACHINE)
    for (const [event] of [eventsOf(launch.made.db, CARD_STARTED), eventsOf(review.made.db, REVIEW_RECORDED)]) {
      expect(event).toMatchObject({ isolation: 'partial', isolationGaps: expect.arrayContaining([expect.stringContaining(FENCE_MECHANISM)]) as unknown })
      expect(Object.keys(event!)).not.toContain('mechanism')
    }
  })
})

function fenceSpecOf(argv: readonly string[]): FenceSpec {
  return JSON.parse(argv.at(-1)!) as FenceSpec
}

function expectWrapped(command: string, argv: readonly string[]): FenceSpec {
  expect(command).toBe(process.execPath)
  expect(argv).not.toContain(SANDBOX_OFF)
  const spec = fenceSpecOf(argv)
  expect(spec).toMatchObject({ command: program, policy: { tree } })
  expect(spec.args[0]).toBe(SANDBOX_OFF)
  return spec
}

function starterOver(client: ClientAdapter, spawned: DetachedSpawn[], killed: unknown[][], treePr = 'true'): ShiftCardStarter {
  const text = parkingFileText({ card: `#${CARD} a-card [implement/construct/S/cheap/auto] · depends — · blocks —`, branch: 'feat/a-card', touches: ['scripts/x.ts'], continue: 'stop', who: 'shift', body: 'unused' })
  const ports: Partial<StarterPorts> = {
    client,
    fence: sessionFence(),
    read: () => text,
    cut: () => tree,
    base: () => sha('b'),
    spawnDetached: (run) => {
      spawned.push(run)
      return 4242
    },
    pgidOf: pid => pid,
    kill: (...signalled) => killed.push(signalled),
    uuid: () => SESSION,
    envOf: () => ({}),
    prompt: () => PROMPT,
    cardSessions: () => [],
  }
  return new ShiftCardStarter({ launchDir: path.join(root, 'launch'), treePr }, ports as StarterPorts, {})
}

describe('a node where the fence stands', () => {
  it('launch wraps the client, every word reaches the wrapper whole, and tree-pr runs after it outside the fence', () => {
    const [spawned, killed]: [DetachedSpawn[], unknown[][]] = [[], []]
    const [recorder, argvFile, published] = ['recorder', 'argv', 'published'].map(name => path.join(root, name)) as [string, string, string]
    executable(recorder, `#!/bin/sh\nprintf '%s\\0' "$@" > '${argvFile}'\n`)
    const starter = starterOver(unconfined, spawned, killed, `sh -c 'printf "%s" "$0" > ${published}'`)
    const start = starter.start({ cardId: CARD, lane: null })
    expect(start.kind).toBe('started')
    mkdirSync(path.join(root, 'launch'))
    const [flag, script, ...positional] = spawned[0]!.args as [string, string, ...string[]]
    const node = shellWord(process.execPath)
    expect(script.split(node)).toHaveLength(2)
    expect(script.indexOf(node)).toBeLessThan(script.indexOf(published))
    const ran = spawnSync('sh', [flag, script.replace(node, () => shellWord(recorder)), ...positional], { encoding: 'utf8', env: process.env })
    expect({ status: ran.status, errors: ran.stderr }).toEqual({ status: 0, errors: '' })
    const argv = readFileSync(argvFile, 'utf8').split('\0').slice(0, -1)
    expect(expectWrapped(process.execPath, argv)).toMatchObject({ args: [SANDBOX_OFF, PROMPT], policy: { treeWritable: true } })
    expect(readFileSync(published, 'utf8')).toBe(String(CARD))
  })

  it('a stop ends the wrapper with a signal it can pass on, and a client that confines itself as before', () => {
    const killed: unknown[][] = []
    const card = { session: SESSION, worktree: tree, branch: 'feat/a-card', base: sha('b'), pid: 4242, pgid: 4242, contour: 'cheap' as const }
    starterOver(unconfined, [], killed).stop(card)
    starterOver(claudeClient, [], killed).stop(card)
    expect(killed).toEqual([[-4242, 'SIGTERM'], [-4242, 'SIGKILL']])
  })

  it('the return of a session to its tree is wrapped too, and its ceiling is the limit of the fence', () => {
    const programs = new InMemoryPrograms(() => ({ exitCode: 0 }))
    const bus = { read: () => ({ session: SESSION, cardText: null }) } as unknown as TreePullRequests
    expect(claudeResume(bus, unconfined, 'bus.db', {}, undefined, 60_000, programs)(CARD, tree, PROMPT)).toBe(true)
    const call = programs.calls[0]!
    expect(expectWrapped(call.program, call.args).limitMs).toBe(60_000)
    expect(call).toHaveProperty('options.endSignal', 'SIGTERM')
  })

  it('answer starts the wrapper and never the client', async () => {
    const runs: AnswerRun[] = []
    const dir = path.join(root, 'answers')
    const answerer = claudeAnswerer(dir, { client: unconfined, cardText: () => 'the card', available: () => false, remoteHead: () => null, newSession: () => SESSION, now: Date.now, publish: () => {}, spawn: async (run) => {
      runs.push(run)
      return 1
    } })
    const lease = { taskKey: `answer:${CARD}:1`, queue: 'answer' as const, cardId: CARD, pr: PR, head: sha('a'), leaseGen: 1, actor: 'worker:answer:1' }
    await expect(answerer({ lease, source: { kind: 'changes', findings: [], events: [], decisions: [] }, widened: null, card: { session: SESSION, worktree: tree, branch: 'feat/a-card' } })).rejects.toThrow('exited 1')
    expect(runs).toHaveLength(1)
    const { policy } = expectWrapped(runs[0]!.command, runs[0]!.argv)
    expect(policy.reads).toContain(dir)
    expect(policy.writes.some(file => path.dirname(file) === dir)).toBe(true)
  })

  it('review starts the wrapper in the review tree, which it may read and not write, with the verdict as its one file', async () => {
    const asked: SpawnSessionParams[] = []
    const invocations: { command: string, args: string[] }[] = []
    const trees = new ReviewTrees('/repo', path.join(root, 'reviews'), { git: (_cwd, args) => {
      if (args.includes('add'))
        execFileSync('git', ['clone', '-q', tree, args.find(word => word.startsWith(path.join(root, 'reviews')))!], { stdio: 'ignore' })
    }, worktrees: () => [], prepare: () => {}, state: () => ({ head: sha('a'), status: [] }) })
    const lease = { taskKey: `review:${CARD}:${PR}:${sha('a')}`, queue: 'review' as const, cardId: CARD, pr: PR, head: sha('a'), leaseGen: 1, actor: 'worker:review:1' }
    const reviewer = claudeReviewer(unconfined, trees, { ...reviewStartOnTheFake(), env: { PATH: process.env.PATH } }, async (params) => {
      asked.push(params)
      execFileSync('git', ['-C', params.cwd, 'config', 'user.name', 'Fence'])
      execFileSync('git', ['-C', params.cwd, 'config', 'user.email', 'fence@example.invalid'])
      invocations.push(clientInvocation(unconfined, { kind: 'start', role: 'review', session: params.sessionId, cwd: params.cwd, prompt: params.prompt, addDirs: params.addDirs ?? [], pick: { model: null }, policy: params.policy }, { fence: params.fence }))
      return 1
    })
    await expect(reviewer(lease, fullReview('a fixed plan'))).rejects.toThrow('exited 1')
    const reviewTree = path.join(root, 'reviews', asked[0]!.sessionId)
    expect(asked[0]!.cwd).toBe(reviewTree)
    expect(invocations[0]!.command).toBe(process.execPath)
    expect(fenceSpecOf(invocations[0]!.args)).toMatchObject({ command: program, policy: { tree: reviewTree, treeWritable: false, writes: [`${reviewTree}.verdict.json`] } })
  })

  it('a start site that wraps nothing starts nothing', async () => {
    const [stdoutPath, stderrPath] = [path.join(root, 'out'), path.join(root, 'err')]
    await expect((async () => spawnSession(unconfined, { role: 'review', policy: policyOf('review'), cwd: tree, sessionId: SESSION, prompt: PROMPT, stdoutPath, stderrPath }))()).rejects.toThrow('wraps it in no fence')
    expect(existsSync(stdoutPath)).toBe(false)
  })
})
