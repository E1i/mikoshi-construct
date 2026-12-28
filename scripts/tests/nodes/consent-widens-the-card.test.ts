import type { Question } from '../../core/ports/question.js'
import type { AnswerOutcome } from '../../nodes/answer/duties/index.js'
import type { CardStart, CardStarter, QueuedCard, StartedCard } from '../../nodes/launch/launch-executor.js'
import type { SessionContinuer, StarterPorts } from '../../nodes/launch/launch-starter.js'
import type { RequestOutcome, RequestTools } from '../../window/window-requests.js'
import type { Lease } from '../bus/bus-fake.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { runAdmit } from '../../../src/commands/intake/admit.js'
import { CARD_ADMITTED, CARD_ANSWERED, CARD_STARTED, CARD_STOPPED, OWNER_WAIT_CLOSED, OWNER_WAIT_OPENED, QUESTION_AGENT, QUESTION_OWNER, SHARD_DECIDED, SHARD_ISSUED, WINDOW_REQUEST } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { BUS_DB_VARIABLE } from '../../core/layout/bus-path.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { MachineSessions } from '../../core/quality/machine-sessions.js'
import * as intake from '../../intake/bus-intake.js'
import { ANSWER_RESTARTS } from '../../nodes/answer/answer-executor.js'
import { ownerQuestionPath } from '../../nodes/answer/answer-prompts.js'
import { QUESTION_EXAMPLE } from '../../nodes/answer/answer-questions.js'
import { claudeAnswerer } from '../../nodes/answer/answerer.js'
import { pendingPathsOf } from '../../nodes/answer/duties/index.js'
import { unselectedInTree } from '../../nodes/answer/duties/tree.js'
import { ShiftCardStarter } from '../../nodes/launch/launch-starter.js'
import { LaunchDuty } from '../../nodes/launch/launch-worker.js'
import { decisionsFileOf } from '../../policy/decisions/decisions.js'
import { cardDecisionCommand, DECISIONS_SCOPE } from '../../policy/shards.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { AnswerExecutorOnTheFake as AnswerExecutor } from '../bus/answer-detection.js'
import { busOnFakeStore, decisionEventReadsOnFakeStore, intakeOnFakeStore, LaunchNodeOnFakeStore, nodeSupplyOnFakeStore, openBusWaitOnFakeStore, windowRequestBusOnFakeStore } from '../bus/bus-fake.js'
import { decisionsAdderOfBus, decisionsSettlerOfBus } from '../bus/decisions-on.js'
import { ranTheGreenGate } from '../bus/gate-stream.js'
import { cardBody } from '../bus/github-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, cardTransitionsOnTheFake, eventsOf, LAUNCH_BUS, liveBench, mergeBench, projectionsOnTheFake } from '../bus/merge-bench.js'
import { ownerChooses } from '../bus/option-answer.js'
import { requestFromWindow, WindowRequests } from '../bus/window-requests-on.js'
import { claudeClient } from '../client/claude-client.js'
import { questionBlock, questionRecord } from './question-report.js'

const { appendEvent, leaseNext, queueTask, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const { busCardAdmissions, busCardEvents, cardStatesOfTheBus } = intakeOnFakeStore(Rejection, { intake, contract: BUS_CONTRACT, cardsOf: cardBusOnTheFake })
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const DECISION_EVENT_READS = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)
const openBusWait = openBusWaitOnFakeStore(Rejection)
const LAUNCH_ON_THE_FAKE = { rejection: Rejection, bus: LAUNCH_BUS, duty: LaunchDuty }
const NODE_SUPPLY = nodeSupplyOnFakeStore(cardTransitionsOnTheFake())

const PR = 3147
const CARD = PR + 100
const BRANCH = `feat/card-${CARD}`
const SESSION = `card-session-${CARD}`
const TOUCHED = 'scripts/a.ts'
const ASKED = 'scripts/core/asked.ts'
const R1_PATH = 'eslint.config.mjs'
const OLD_TEST = 'scripts/tests/old.test.ts'
const NEW_TEST = 'scripts/tests/moved/new.test.ts'
const TITLE = 'the card proves its law'
const OTHER_TITLE = 'the card keeps its guard'
const OLD_RUN = `pnpm exec vitest run ${OLD_TEST}`
const NEW_RUN = `pnpm exec vitest run ${NEW_TEST}`
const MAY_IT = 'may the card edit one more file?'
const HEADER = path.join(import.meta.dirname, '../../nodes/launch/header.md')

const closers: (() => void)[] = []

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  closers.splice(0).forEach(close => close())
})

function scratch(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'consent-widens-'))
  closers.push(() => rmSync(root, { recursive: true, force: true }))
  return root
}

function git(tree: string, ...args: string[]): string {
  return execFileSync('git', ['-C', tree, '-c', 'user.name=bus', '-c', 'user.email=bus@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

function write(tree: string, file: string, text: string): void {
  mkdirSync(path.dirname(path.join(tree, file)), { recursive: true })
  writeFileSync(path.join(tree, file), text)
}

function committed(tree: string, message: string): string {
  git(tree, 'add', '-A')
  git(tree, 'commit', '-q', '-m', message)
  return git(tree, 'rev-parse', 'HEAD')
}

function testFile(...titles: string[]): string {
  return `import { describe, it } from 'vitest'\n\ndescribe('the node', () => {\n${titles.map(title => `  it('${title}', () => {})\n`).join('')}})\n`
}

const WITNESSES = [
  { id: 'W1', run: OLD_RUN, test: TITLE, head: 'pass', base: 'fail', proves: 'the law' },
  { id: 'W2', run: OLD_RUN, test: OTHER_TITLE, head: 'pass', base: 'fail', proves: 'the guard' },
]

interface World {
  bench: MergeBench
  tree: string
  home: string
  channel: string
}

function world(): World {
  const bench = liveBench()
  closers.push(() => bench.close())
  const home = scratch()
  const tree = path.join(home, `mc-${CARD}`)
  const base = { 'construct.json': `${JSON.stringify({ harness: { command: 'true' }, shift: { prepush: [] } })}\n`, [TOUCHED]: 'export const a = 1\n', [ASKED]: 'export const asked = 1\n', [R1_PATH]: 'export default []\n' }
  for (const [file, text] of Object.entries(base))
    write(tree, file, text)
  git(tree, 'init', '-q', '-b', 'main')
  git(tree, 'update-ref', 'refs/remotes/origin/main', committed(tree, 'base'))
  git(tree, 'checkout', '-q', '-b', BRANCH)
  write(tree, OLD_TEST, testFile(TITLE, OTHER_TITLE))
  const head = committed(tree, 'the work of the card')

  mkdirSync(path.join(home, '.construct', 'parking'), { recursive: true })
  vi.stubEnv(BUS_DB_VARIABLE, bench.busPath)
  vi.stubEnv('HOME', home)
  writeFileSync(decisionsFileOf(bench.busPath), '')
  const { db } = bench
  const body = `card: #${CARD} a-card [implement/runner/S/cheap/owner] · depends — · blocks —\nbranch: ${BRANCH}\ntouches: ${TOUCHED}, scripts/tests/**\ncontinue: stop\nwho: shift\n\nDo the thing.\n\nwitnesses: ${JSON.stringify(WITNESSES)}\n`
  const admitted = runAdmit({ file: path.join(home, `${CARD}.md`), body, dir: tree, dryRun: false, autoConfirm: true, events: busCardEvents(db), admissions: busCardAdmissions(db), cardStates: () => cardStatesOfTheBus(db) }, bench.clock.now)
  expect(admitted.status).toBe('admitted')
  const w = { bench, tree, home, channel: path.join(home, 'channel') }
  record(w, CARD_STARTED, { session: SESSION, worktree: tree, branch: BRANCH, base: head })
  record(w, CARD_STOPPED, { reason: QUESTION_AGENT, detail: 'finish the card' })
  return w
}

function record({ bench }: World, type: string, payload: Record<string, unknown>, cardId: number | null = CARD): void {
  appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type, actor: 'worker:launch:launch-1', cardId, pr: null, head: null, dedupeKey: `${type}:by-the-test`, payload, legacy: false })
  bench.tick()
}

function bodyOf({ bench }: World): string {
  return String(eventsOf(bench.db, CARD_ADMITTED).at(-1)!.text)
}

function touchesOf(w: World): string {
  return /^touches: (.*)$/m.exec(bodyOf(w))![1]!
}

function witnessesOf(w: World): unknown {
  return JSON.parse(/^witnesses: (.*)$/m.exec(bodyOf(w))![1]!)
}

function waitStates({ bench }: World): string[] {
  reduce(bench.db, 'pending', projectionsOnTheFake())
  return (bench.db.prepare('SELECT state FROM owner_waits ORDER BY id').all() as { state: string }[]).map(row => row.state)
}

function openWait({ bench }: World): string {
  const [wait, ...others] = bench.db.prepare(`SELECT id FROM owner_waits WHERE state = 'open'`).all() as { id: string }[]
  expect(others).toEqual([])
  return wait!.id
}

interface Round {
  outcome: AnswerOutcome
  prompts: string[]
}

type Reply = (tree: string) => string | null

function leasedAnswer({ bench }: World): Lease {
  const { db, clock } = bench
  const lease = (): Lease | null => leaseNext(db, pullRequests(db), clock.now().toISOString(), 'answer', 'worker:answer:worker-1')
  const queued = lease()
  if (queued !== null)
    return queued
  const { id } = db.prepare('SELECT max(id) AS id FROM events WHERE type = ?').get(CARD_STOPPED) as { id: number }
  queueTask(db, clock.now().toISOString(), { queue: 'answer', cardId: CARD, stop: id })
  return lease()!
}

async function answerRound(w: World, ...replies: Reply[]): Promise<Round> {
  const { bench, tree, home } = w
  const lease = leasedAnswer(w)
  const answers = path.join(home, 'answers')
  const prompts: string[] = []
  const answerer = claudeAnswerer(answers, {
    client: claudeClient,
    cardText: () => bodyOf(w),
    available: () => true,
    remoteHead: () => git(tree, 'rev-parse', 'HEAD'),
    pending: pendingPathsOf,
    unselected: (card, body) => unselectedInTree(card.worktree, body),
    spawn: async (run) => {
      const reply = replies[Math.min(prompts.length, replies.length - 1)]!
      prompts.push(run.argv.join('\n'))
      ranTheGreenGate(run)
      const question = reply(tree)
      if (question !== null)
        writeFileSync(ownerQuestionPath(answers, SESSION, lease.leaseGen), question)
      return 0
    },
    newSession: () => SESSION,
    now: Date.now,
    publish: () => void committed(tree, 'the answer'),
  })
  const executor = new AnswerExecutor({ cards: cardTransitionsOnTheFake(), silentMs: SILENT_MS, db: bench.db, answerer, ownerMerges: () => '', clock: bench.clock.now, trees: { home, exists: existsSync, branchOf: () => BRANCH, recreate: () => {}, bringTo: () => {} }, liveSession: () => null, prepare: () => {} })
  const outcome = await executor.answer(lease)
  reduce(bench.db, 'pending', projectionsOnTheFake())
  return { outcome, prompts }
}

const asks = (raw: string): Reply => () => raw

function edits(files: Record<string, string>, removed: readonly string[] = []): Reply {
  return (tree) => {
    for (const [file, text] of Object.entries(files))
      write(tree, file, text)
    for (const file of removed)
      rmSync(path.join(tree, file), { force: true })
    return null
  }
}

function refuse(): never {
  throw new Error('the request uses no other tool')
}

function busRuns({ bench, channel, tree }: World, bus = WINDOW_REQUEST_BUS): RequestOutcome[] {
  const { db, clock, busPath } = bench
  const tools: RequestTools = { treeOf: refuse, exists: refuse, cutTree: refuse, dryRunOf: refuse, addDecision: decisionsAdderOfBus(db, busPath, clock.now, DECISION_EVENT_READS), settleDecisions: decisionsSettlerOfBus(db, busPath, clock.now, projectionsOnTheFake(), DECISION_EVENT_READS), causeHolds: refuse, closePr: refuse, closeDropped: () => [] }
  const outcomes = new WindowRequests(db, clock.now, tools, bus, channel, () => null, tree, {} as never).run()
  reduce(db, 'pending', projectionsOnTheFake())
  return outcomes
}

function requested(w: World, request: Record<string, unknown>, bus = WINDOW_REQUEST_BUS): RequestOutcome {
  requestFromWindow(bus, w.bench.db, w.bench.clock.now().toISOString(), 'test', request)
  return busRuns(w, bus)[0]!
}

function ownerTakes(w: World, option: number): RequestOutcome {
  return requested(w, ownerChooses(w.bench.db, w.channel, openWait(w), option, w.bench.clock.now()))
}

function windowTakes(w: World, option: number, bus = WINDOW_REQUEST_BUS): RequestOutcome {
  return requested(w, { kind: 'owner.wait.close', id: openWait(w), answer: String(option) }, bus)
}

function shardIssued(w: World): void {
  record(w, SHARD_ISSUED, { id: 'ws-1', by: 'owner', scope: DECISIONS_SCOPE, until: new Date(w.bench.clock.now().getTime() + 3_600_000).toISOString(), window: 1 }, null)
}

function stoppedOn(w: World, question: Question): void {
  const { bench } = w
  openBusWait(bench.db, [], bench.clock.now().toISOString(), 'worker:answer:s1', { need: 'decision', question, command: cardDecisionCommand(CARD), card: CARD, lift: { on: ['decision', 'amend'] } })
  appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: CARD_STOPPED, actor: 'worker:answer:s1', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:asked`, payload: { reason: QUESTION_OWNER, detail: question.text, widen: question.paths }, legacy: false })
  reduce(bench.db, 'pending', projectionsOnTheFake())
}

function underAShard(question: Partial<Question>): World {
  const w = world()
  shardIssued(w)
  stoppedOn(w, questionRecord(MAY_IT, { card: CARD, ...question }))
  return w
}

function taughtByTheHeader(): Question {
  return JSON.parse(/^```question\n([\s\S]*?)\n```$/m.exec(readFileSync(HEADER, 'utf8'))![1]!) as Question
}

function withoutTheWiden(question: Question): string {
  return JSON.stringify({ ...question, options: question.options.map(({ action: _action, ...option }) => option) })
}

const UNWIDENED = withoutTheWiden(questionRecord(MAY_IT, { kind: 'owner-kept-decision', paths: [ASKED] }))

class RecordingStarter implements CardStarter, SessionContinuer {
  readonly continued: QueuedCard[] = []

  constructor(private readonly worktree: string) {}

  start(): CardStart {
    return { kind: 'started', card: { session: 's-1', worktree: this.worktree, branch: BRANCH, base: 'f'.repeat(40), pid: 4242, pgid: 4242 } }
  }

  stop(): void {}

  continueFrom(card: QueuedCard, from: StartedCard): CardStart {
    this.continued.push(card)
    return { kind: 'started', card: { ...from, session: `s-c${this.continued.length}` } }
  }
}

async function launchEndingOn(contour: 'cheap' | 'ladder', ...blocks: string[]): Promise<{ continued: QueuedCard[], waits: Record<string, unknown>[], stops: Record<string, unknown>[] }> {
  const bench = mergeBench()
  closers.push(() => bench.close())
  const worktree = scratch()
  write(worktree, ASKED, 'export {}\n')
  const starter = new RecordingStarter(worktree)
  const text = `card: #${CARD} a-card [implement/construct/M/${contour}/owner] · depends — · blocks —\nbranch: ${BRANCH}\ntouches: ${TOUCHED}\ncontinue: auto\nwho: shift\n\nDo it.\n`
  appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'worker:intake:window', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:1`, payload: { card: `#${CARD}`, lane: 'lane-1', decision: 'auto', contour, depends: [], admission: 'admission-1', text, textSha: textSha(text) }, legacy: false })
  bench.tick()
  const node = new LaunchNodeOnFakeStore(LAUNCH_ON_THE_FAKE, { silentMs: SILENT_MS, db: bench.db, starter, ladder: starter, continuer: starter, clock: bench.clock.now, session: 'node-1', mode: 'live', env: {}, processes: { commandLine: () => null, signalGroup: () => {} }, pidAlive: () => false, collected: () => null, atContextLine: () => false, handedOff: () => true, reportOf: () => `done: x\n${blocks.join('\n')}\n`, machine: new MachineSessions(scratch(), () => false, 16), lanes: () => 4, disk: () => ({ bavail: 1, bsize: 1024 ** 4 }), isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }) })
  const controller = new AbortController()
  await node.run({ pause: async () => controller.abort(), signal: controller.signal, supply: NODE_SUPPLY })
  bench.tick()
  node.stopOverdue()
  bench.tick()
  return { continued: starter.continued, waits: eventsOf(bench.db, OWNER_WAIT_OPENED), stops: eventsOf(bench.db, CARD_STOPPED) }
}

interface ReviewTask {
  key: string
  state: string
}

function reviewsOf({ bench }: World): ReviewTask[] {
  return bench.db.prepare(`SELECT task_key AS key, state FROM tasks WHERE queue = 'review' ORDER BY id`).all() as unknown as ReviewTask[]
}

describe('a consent widens the card (#3247)', () => {
  it('after a yes to a question with a path the next round commits that file and asks no second question', async () => {
    for (const taught of [QUESTION_EXAMPLE as Question, taughtByTheHeader()]) {
      const w = world()
      expect(taught.paths).toEqual([R1_PATH])
      w.bench.gitHub.open({ number: PR, head: git(w.tree, 'rev-parse', 'HEAD'), body: cardBody(PR), ref: BRANCH, required: 'failure' })
      w.bench.tick()
      const asked = await answerRound(w, asks(JSON.stringify(taught)))
      expect(asked.outcome).toMatchObject({ kind: 'stopped', reason: QUESTION_OWNER })
      expect(touchesOf(w)).not.toContain(R1_PATH)

      const answer = ownerTakes(w, 1)

      expect(answer.kind, answer.detail).toBe('done')
      expect(touchesOf(w)).toContain(R1_PATH)
      expect(waitStates(w)).toEqual(['closed'])
      w.bench.tick()
      expect(w.bench.db.prepare(`SELECT state FROM tasks WHERE queue = 'answer' AND state = 'queued'`).all()).toHaveLength(1)
      const next = await answerRound(w, edits({ [R1_PATH]: 'export default [{}]\n' }))
      expect(next.outcome, JSON.stringify(next.outcome)).toMatchObject({ kind: 'answered' })
      expect(git(w.tree, 'show', '--name-only', '--format=', 'HEAD')).toBe(R1_PATH)
      expect(eventsOf(w.bench.db, OWNER_WAIT_OPENED)).toHaveLength(1)
    }
  })

  it('a window yes under a shard widens the touches in the step that closes the wait', () => {
    const w = underAShard({ paths: [ASKED] })

    const answer = windowTakes(w, 1)

    expect(answer.kind, answer.detail).toBe('done')
    expect(answer.detail).toContain(`widened the touches by ${ASKED}`)
    expect(answer.detail).not.toContain('the window writes the amend')
    expect(touchesOf(w)).toContain(ASKED)
    expect(bodyOf(w)).not.toContain('Owner, verbatim')
    expect(waitStates(w)).toEqual(['closed'])
    expect(eventsOf(w.bench.db, SHARD_DECIDED)).toHaveLength(1)

    const refused = underAShard({ paths: [ASKED] })
    const before = bodyOf(refused)
    expect(windowTakes(refused, 1, { ...WINDOW_REQUEST_BUS, closedPaths: () => [ASKED] })).toMatchObject({ kind: 'refused', detail: expect.stringContaining(`stays open: the widen of ${ASKED} is not written`) as unknown })
    expect([bodyOf(refused), waitStates(refused), eventsOf(refused.bench.db, SHARD_DECIDED)]).toEqual([before, ['open'], []])

    const reserved = underAShard({ paths: [R1_PATH] })
    expect(windowTakes(reserved, 1)).toMatchObject({ kind: 'refused', detail: expect.stringContaining('a path of risk R1') as unknown })
    expect([touchesOf(reserved).includes(R1_PATH), waitStates(reserved)]).toEqual([false, ['open']])
  })

  it('an answer that refuses the path leaves the touches unchanged', () => {
    for (const takes of [ownerTakes, windowTakes]) {
      const w = underAShard({ paths: [ASKED] })
      const before = touchesOf(w)

      const answer = takes(w, 2)

      expect(answer.kind, answer.detail).toBe('done')
      expect([touchesOf(w), waitStates(w)]).toEqual([before, ['closed']])
    }
  })

  it('a question with a path and no widen action goes back to its launch or answer session with the reason and opens no owner wait', async () => {
    const reason = `the question names ${ASKED} in paths and no option has "action": "widen"`

    const launched = await launchEndingOn('cheap', `\`\`\`question\n${UNWIDENED}\n\`\`\``)
    expect([launched.waits, launched.stops]).toEqual([[], []])
    expect(launched.continued.map(card => card.returned)).toEqual([expect.stringContaining(reason)])

    const w = world()
    const round = await answerRound(w, asks(UNWIDENED), edits({ [TOUCHED]: 'export const a = 2\n' }))
    expect(round.outcome).toMatchObject({ kind: 'answered' })
    expect(round.prompts).toHaveLength(2)
    expect(round.prompts[0]).not.toContain(reason)
    expect(round.prompts[1]).toContain(reason)
    expect(round.prompts[1]).toContain('finish the card')
    expect(eventsOf(w.bench.db, OWNER_WAIT_OPENED)).toEqual([])
  })

  it('a question no session repairs still opens its owner wait with the raw text', async () => {
    const w = world()
    const round = await answerRound(w, asks(UNWIDENED))
    expect(round.prompts).toHaveLength(ANSWER_RESTARTS + 1)
    expect(eventsOf(w.bench.db, OWNER_WAIT_OPENED)).toEqual([expect.objectContaining({ text: expect.stringContaining(UNWIDENED) as unknown })])

    const ladder = await launchEndingOn('ladder', `\`\`\`question\n${UNWIDENED}\n\`\`\``)
    expect(ladder.continued).toEqual([])
    expect(ladder.waits).toEqual([expect.objectContaining({ text: expect.stringContaining(UNWIDENED) as unknown })])
  })

  it('a well-formed owner question beside a refused one opens its wait at once', async () => {
    const both = await launchEndingOn('cheap', `\`\`\`question\n${UNWIDENED}\n\`\`\``, questionBlock('may the card be cut in two?', { kind: 'card-recut' }))
    expect(both.continued).toEqual([])
    expect(both.waits).toHaveLength(2)
  })

  it('the launch starter puts the reason before the continuation', () => {
    const prompts: string[] = []
    const worktree = scratch()
    const ports: StarterPorts = {
      client: claudeClient,
      read: () => `card: #${CARD} a-card [implement/construct/S/cheap/auto] · depends — · blocks —\nbranch: ${BRANCH}\ntouches: ${TOUCHED}\ncontinue: auto\nwho: shift\n\nDo it.\n`,
      cut: refuse,
      base: () => 'b'.repeat(40),
      spawnDetached: () => 4242,
      pgidOf: pid => pid,
      identityOf: pid => ({ pid, pgid: pid, lstart: 'now' }),
      kill: () => {},
      uuid: () => 'sess-next',
      envOf: () => ({}),
      prompt: (task) => {
        prompts.push(task.body)
        return task.body
      },
      changedPaths: () => [],
      readReport: () => null,
      cardSessions: () => [],
      readTranscript: () => null,
      treeFile: () => null,
      unfinishedMerge: () => null,
    }
    const from: StartedCard = { session: 's-1', worktree, branch: BRANCH, base: 'b'.repeat(40), pid: 1, pgid: 1, contour: 'cheap' }
    const starter = new ShiftCardStarter({ launchDir: scratch(), treePr: 'true' }, ports, {})

    expect(starter.continueFrom({ cardId: CARD, lane: null }, from).kind).toBe('started')
    expect(starter.continueFrom({ cardId: CARD, lane: null, returned: 'write it again' }, from).kind).toBe('started')

    expect(prompts[1]).toBe(`write it again\n\n${prompts[0]}`)
  })

  it('after a round moves the test of a witness the review reads the card with the new command', async () => {
    const rounds = {
      moved: edits({ [NEW_TEST]: testFile(TITLE, OTHER_TITLE) }, [OLD_TEST]),
      copied: edits({ [NEW_TEST]: testFile(TITLE, OTHER_TITLE) }),
    }
    for (const [how, round] of Object.entries(rounds)) {
      const w = world()
      const { bench, tree } = w
      const lagging = git(tree, 'rev-parse', 'HEAD')
      bench.gitHub.open({ number: PR, head: lagging, body: cardBody(PR), ref: BRANCH })
      bench.tick()
      const [old, ...others] = reviewsOf(w)
      expect([old?.state, others], how).toEqual(['queued', []])

      const { outcome } = await answerRound(w, round)

      expect(outcome, how).toMatchObject({ kind: 'answered' })
      const [request, ...more] = eventsOf(bench.db, WINDOW_REQUEST)
      expect(more, how).toEqual([])
      expect(request, how).toEqual({ kind: 'amend', card: CARD, auto_confirm: true, witness: WITNESSES.map(field => `${field.id}=${JSON.stringify({ ...field, run: NEW_RUN })}`) })
      expect(busRuns(w).map(each => [each.kind, each.detail]), how).toEqual([['done', expect.stringContaining(`#${CARD} amended`)]])
      expect(witnessesOf(w), how).toEqual(WITNESSES.map(field => ({ ...field, run: NEW_RUN })))

      bench.tick()
      const onTheOldHead = reviewsOf(w)
      expect(onTheOldHead.map(each => each.state), how).toEqual(['superseded', 'queued'])
      expect(onTheOldHead[0]!.key, how).toBe(old!.key)

      bench.gitHub.open({ number: PR, head: git(tree, 'rev-parse', 'HEAD'), body: cardBody(PR), ref: BRANCH })
      bench.tick()
      const bodyKey = onTheOldHead[1]!.key.replace(lagging, '')
      expect(reviewsOf(w).filter(each => each.state === 'queued').map(each => each.key.replace(git(tree, 'rev-parse', 'HEAD'), '')), how).toEqual([bodyKey])
    }
  })

  it('a round that moves no witness writes no request', async () => {
    const quiet: Record<string, Reply> = {
      'an edit of the code': edits({ [TOUCHED]: 'export const a = 2\n' }),
      'a title declared in two new files': edits({ [NEW_TEST]: testFile(TITLE), 'scripts/tests/another.test.ts': testFile(TITLE) }),
      'a title that only contains the one of the witness': edits({ [NEW_TEST]: testFile(`${TITLE} twice`) }),
    }
    for (const [how, round] of Object.entries(quiet)) {
      const w = world()
      expect((await answerRound(w, round)).outcome, how).toMatchObject({ kind: 'answered' })
      expect(eventsOf(w.bench.db, WINDOW_REQUEST), how).toEqual([])
    }
  })

  it('a title gone from every file is not pushed', async () => {
    const w = world()
    const head = git(w.tree, 'rev-parse', 'HEAD')
    const { outcome } = await answerRound(w, edits({ [NEW_TEST]: testFile('another title') }, [OLD_TEST]))
    expect(outcome).toMatchObject({ kind: 'denied', denial: { detail: expect.stringContaining(`-t '${TITLE}' selects no test`) as unknown } })
    expect(git(w.tree, 'rev-parse', 'HEAD')).toBe(head)
    expect([eventsOf(w.bench.db, CARD_ANSWERED), eventsOf(w.bench.db, WINDOW_REQUEST)]).toEqual([[], []])
  })

  it('a request that makes the witness weaker waits for the owner and leaves the card as it was', () => {
    const w = world()
    const before = bodyOf(w)
    const weaker = `W1=${JSON.stringify({ ...WITNESSES[0], base: 'pass' })}`
    const unchanged = `W2=${JSON.stringify(WITNESSES[1])}`

    const outcome = requested(w, { kind: 'amend', card: CARD, witness: [weaker, unchanged], auto_confirm: true })

    expect(outcome).toMatchObject({ kind: 'refused', detail: expect.stringContaining('a weaker witness waits for the owner') as unknown })
    expect(bodyOf(w)).toBe(before)
    expect(waitStates(w)).toEqual(['open'])
    expect(eventsOf(w.bench.db, OWNER_WAIT_CLOSED)).toEqual([])
  })
})
