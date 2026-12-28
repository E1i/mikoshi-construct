import type { ShiftTask } from '../../../src/card/task-file.js'
import type { StoredEvent } from '../../core/events/stored-event.js'
import type { Question } from '../../core/ports/question.js'
import type { Answerer, AnswerRequest } from '../../nodes/answer/answerer-contract.js'
import type { CardTreeTools } from '../../nodes/answer/card-tree.js'
import type { AnswerOutcome, AnswerRun, TreeMerge } from '../../nodes/answer/duties/index.js'
import type { Lease, Queue } from './bus-fake.js'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { NOT_MINE, notMine } from '../../core/card/card-automaton.js'
import { bodyNotFoldedYet } from '../../core/card/card-bodies.js'
import { CARD_DECISIONS_HEADING, cardDecisionBlock, withCardDecisions } from '../../core/decisions/card-decisions.js'
import { inboxText } from '../../core/decisions/inbox.js'
import { ANSWER_STEP, BOARD_ALARM, CARD_ADMITTED, CARD_ANSWERED, CARD_STARTED, CARD_STOPPED, DECISION_RECORDED, OWNER_WAIT_OPENED, POLICY_DENIED, QUESTION_OWNER, REJECTED, REVIEW_RECORDED, SCOPE_WIDENED, SHARD_ISSUED, TASK_ENQUEUED, TASK_RELEASED, TASK_REQUEUED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { SECURITY_INVARIANTS, WIDEN_DECIDED_BY_THE_WINDOW } from '../../core/ports/bus-contract.js'
import { headOf, all as pullRequests } from '../../core/pr/pr-readings.js'
import { cardBodyReadsOf } from '../../core/repositories/card-body-repository.js'
import { cardContract } from '../../intake/card-contract.js'
import { importJournal } from '../../intake/import.js'
import { intakeWritesOf } from '../../intake/intake-repository.js'
import { answerActionOf } from '../../nodes/answer/answer-action.js'
import { questionAskedTwiceLine } from '../../nodes/answer/answer-executor.js'
import { ownerQuestionPath } from '../../nodes/answer/answer-prompts.js'
import { answerSourceOf, NO_RECORDED_SESSION } from '../../nodes/answer/answer-source.js'
import { AMEND_NOT_FOLDED, answerLeaseOrderAmong, answerScopeOf, answerStepLine, STALE_ANSWER_HEAD, VERDICT_NOT_RECORDED } from '../../nodes/answer/answer-worker.js'
import { claudeAnswerer } from '../../nodes/answer/answerer.js'
import { treeMergeOf } from '../../nodes/answer/duties/index.js'
import { ANSWER_NODE } from '../../nodes/node-rows.js'
import { roleStampOf } from '../../policy/role-contract.js'
import { cardDecisionCommand } from '../../policy/shards.js'
import { transcriptFile } from '../../ports/client/claude/transcript.js'
import { factoryText } from '../../ports/repository-text.js'
import { admitCommandOf } from '../../supervisor/derive-queues.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { readBoard } from '../../window/board.js'
import { claudeClient } from '../client/claude-client.js'
import { writtenQuestion } from '../nodes/question-report.js'
import { answerCandidatesOf, AnswerExecutorOnTheFake as AnswerExecutor } from './answer-detection.js'
import { stillSilent } from './bound-supervisor.js'
import { answerCardBodyOf, AnswerNodeOnFakeStore, busOnFakeStore, decisionEventReadsOnFakeStore, eventsStampOnFakeStore, FAILURES_TO_STOP, FAKE_REVIEW_ROUNDS, keyOf, LAUNCH_STOP_WITH_NO_PULL_REQUEST, LEASE_MS, MERGE_REFUSED, netWatchBusOnFakeStore, nodeSupplyOnFakeStore, reportBusOnFakeStore, runSwitchedNodeOnFakeStore, taskKey, watchBusOnFakeStore, windowBoardReadsOnFakeStore, windowRequestBusOnFakeStore } from './bus-fake.js'
import { recordDecision as recordDecisionWith } from './decisions-on.js'
import { sha } from './github-fake.js'
import { BUS_CONTRACT, projectionsOnTheFake as busProjections, cardBusOnTheFake, cardTransitionsOnTheFake as cardTransitions, eventCount, eventsOf, LAUNCH_BUS, mergeBench, ownerInbox, taskState, WINDOW_BOARD_PARTS } from './merge-bench.js'
import { cardDecisionLines } from './rules-on.js'

const { cardBodyShaOfCard } = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const { appendEvent, appendedAndReduced, completeTask, expireLeases, failTask, leaseNext, openBus, projectionDump, queueTask, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const REVIEW_ROUNDS = FAKE_REVIEW_ROUNDS
const ON_THE_OWNERS_FILE = { paths: ['architecture/owner-merges.md'] }
const IMPORT_BUS = netWatchBusOnFakeStore(DatabaseSync, Rejection)
const DECISION_EVENT_READS = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)
const WATCH_BUS = watchBusOnFakeStore(DatabaseSync, Rejection, existsSync)
const boardReadsOfTheBus = windowBoardReadsOnFakeStore(Rejection, { ...WINDOW_BOARD_PARTS, stillSilent: db => stillSilent(WATCH_BUS, db) })
const PROJECTIONS = busProjections()
const REPORTED_PROJECTIONS = { ...PROJECTIONS, report: reportBusOnFakeStore(DatabaseSync, Rejection, { pullRequests, projections: PROJECTIONS }) }
const STAMP = eventsStampOnFakeStore(Rejection, { read: file => existsSync(file) ? readFileSync(file, 'utf8') : null, write: writeFileSync })
const CARDS = cardTransitions()
const ANSWER_BUS = CARDS.bus
const ANSWER_WIRING = {
  rejection: Rejection,
  supply: nodeSupplyOnFakeStore(CARDS, pullRequests),
  declared: ANSWER_NODE,
  scopeOf: answerScopeOf,
  candidates: (db: DatabaseSync, ts: string) => answerCandidatesOf(db, ts),
  executor: AnswerExecutor,
  cards: CARDS,
  contract: BUS_CONTRACT,
  notMine: (db: DatabaseSync, cardId: number) => notMine(cardContract(cardBodyReadsOf(db), cardBusOnTheFake(db), cardId), 'answer'),
  headOf,
  bodyNotFoldedYet,
  sourceOf: answerSourceOf,
  leaseOrder: answerLeaseOrderAmong,
  lineOf: answerStepLine,
  reasons: { notMine: NOT_MINE, staleHead: STALE_ANSWER_HEAD, verdictNotRecorded: VERDICT_NOT_RECORDED, amendNotFolded: AMEND_NOT_FOLDED },
} as const
const ANSWER_ROOT = readFileSync(path.resolve(import.meta.dirname, '../../nodes/answer/answer-root.ts'), 'utf8')

function recordDecision(db: DatabaseSync, decision: Parameters<typeof recordDecisionWith>[1]): void {
  recordDecisionWith(db, decision, DECISION_EVENT_READS)
}

afterEach(() => {
  vi.restoreAllMocks()
})

const OWNER_MERGES = readFileSync('architecture/owner-merges.md', 'utf8')
const CARD_SESSION = 'card-session-1'
const PUSHED = sha('e')
const SILENT_SESSION_STEPS: unknown = expect.objectContaining({ spawn: null, first_turn: null, gate: null })
const answer = (cardId: number, pr?: number, head?: string): string => taskKey({ queue: 'answer', cardId, pr, head })

function updateRefusedTheMerge(bench: { db: DatabaseSync, clock: { now: () => Date } }, cardId: number, pr: number, head: string): void {
  appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: POLICY_DENIED, actor: 'policy', cardId, pr, head, dedupeKey: `${POLICY_DENIED}:update-${pr}-${head}`, payload: { command: 'update_branch', kind: 'technical', reason: MERGE_REFUSED, detail: 'the card tree could not take main' }, legacy: false })
}

interface Tools {
  runs: AnswerRun[]
  available: boolean
  heads: (string | null)[]
  during: () => void
  published: { branch: string, commitMessage: string }[]
  recreated: { worktree: string, branch: string }[]
  recreating: () => void
  merge: TreeMerge
}

function answerBench(storesPrompts = false) {
  const bench = mergeBench()
  const trees = mkdtempSync(path.join(tmpdir(), 'bus-answer-trees-'))
  const treeOf = (cardId: number): string => path.join(trees, `mc-${cardId}`)
  const home = path.join(trees, 'worktrees')
  const answers = path.join(trees, 'answers')
  const tools: Tools = { runs: [], available: true, heads: [sha('a'), PUSHED], during: () => {}, published: [], recreated: [], recreating: () => {}, merge: { kind: 'none' } }
  const cardTrees: CardTreeTools = {
    home,
    exists: existsSync,
    branchOf: pr => `feat/card-${pr + 100}`,
    recreate: (worktree, branch) => {
      tools.recreating()
      mkdirSync(worktree, { recursive: true })
      tools.recreated.push({ worktree, branch })
    },
    bringTo: () => {},
  }
  const answerer = claudeAnswerer(answers, {
    client: claudeClient,
    cardText: () => null,
    available: card => tools.available && card.session !== NO_RECORDED_SESSION,
    remoteHead: () => tools.heads.shift() ?? null,
    spawn: async (run) => {
      tools.runs.push(run)
      tools.during()
      return 0
    },
    newSession: () => 'new-session-1',
    now: Date.now,
    publish: (card, commitMessage) => {
      tools.published.push({ branch: card.branch, commitMessage })
    },
  })
  const executor = new AnswerExecutor({ liveSession: () => null, cards: cardTransitions(), silentMs: SILENT_MS, db: bench.db, answerer, ownerMerges: () => OWNER_MERGES, clock: bench.clock.now, trees: cardTrees, treeMerge: () => tools.merge, ...(storesPrompts ? { prompts: path.join(trees, 'prompts') } : {}) })
  const ts = (): string => bench.clock.now().toISOString()
  return {
    ...bench,
    tools,
    treeOf,
    home,
    answers,
    startLine: (line: Record<string, unknown>): void => {
      if (typeof line.worktree === 'string')
        mkdirSync(line.worktree, { recursive: true })
      importJournal(intakeWritesOf(bench.db, IMPORT_BUS), JSON.stringify({ event: 'path', path: 'cheap', started: ts(), ...line, ts: ts() }))
    },
    question: (cardId: number, pr?: number, head?: string): string => {
      const { stop } = bench.db.prepare(`SELECT max(id) AS stop FROM events WHERE type = '${CARD_STOPPED}' AND card_id = ?`).get(cardId) as { stop: number }
      return `${answer(cardId, pr, head)}:stop-${stop}`
    },
    leaseAnswer: (actor = 'worker:answer:worker-1'): Lease | null => leaseNext(bench.db, pullRequests(bench.db), ts(), 'answer', actor),
    answer: (lease: Lease): Promise<AnswerOutcome> => executor.answer(lease),
    started: (cardId: number, session = CARD_SESSION): void => {
      mkdirSync(treeOf(cardId), { recursive: true })
      appendEvent(bench.db, { ts: ts(), type: CARD_ADMITTED, actor: 'policy', cardId, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${cardId}`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${cardId}` }, legacy: false })
      appendEvent(bench.db, { ts: ts(), type: CARD_STARTED, actor: 'worker:launch:launch-1', cardId, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${cardId}:${session}`, payload: { session, worktree: treeOf(cardId), branch: `feat/card-${cardId}`, base: sha('1') }, legacy: false })
    },
    stopped: (cardId: number, payload: object, pr: number | null = null, head: string | null = null): void => {
      appendEvent(bench.db, { ts: ts(), type: CARD_STOPPED, actor: 'worker:launch:launch-1', cardId, pr, head, dedupeKey: `${CARD_STOPPED}:${cardId}:${JSON.stringify(payload)}`, payload, legacy: false })
    },
    reviewed: (pr: number, findings: string[]): void => {
      appendEvent(bench.db, { ts: ts(), type: REVIEW_RECORDED, actor: 'worker:review:reviewer-1', cardId: pr + 100, pr, head: sha('a'), dedupeKey: `${REVIEW_RECORDED}:${pr}`, payload: { head: sha('a'), verdict: 'changes', reviewer_session: 'reviewer-1', findings }, legacy: false })
    },
    close: (): void => {
      bench.close()
      rmSync(trees, { recursive: true, force: true })
    },
  }
}

const NINE_ANSWER_ROUNDS_MS = 120_000

describe('the answer queue', () => {
  it('a question.agent stop and a changes verdict on the current head enter answer and a question.owner stop does not', () => {
    const bench = answerBench()
    bench.started(900)
    bench.stopped(900, { reason: 'question.agent', detail: 'which reader owns the session id?' })
    bench.started(901)
    bench.stopped(901, { reason: 'question.owner', detail: 'may the card touch architecture/owner-merges.md?' })
    bench.stopped(902, { reason: 'question.agent', detail: 'answered already' })
    bench.started(902)
    bench.gitHub.open({ number: 990, review: 'failure' })
    bench.gitHub.open({ number: 991, review: 'success', head: sha('b') })
    bench.gitHub.open({ number: 992, review: 'failure', head: sha('c') })
    bench.stopped(1092, { reason: 'question.owner', detail: 'the owner decides' }, 992, sha('c'))
    bench.tick()

    expect(taskState(bench.db, bench.question(900))).toEqual({ state: 'queued', lease_gen: 0, failures: 0 })
    expect(taskState(bench.db, answer(1090, 990, sha('a')))).toEqual({ state: 'queued', lease_gen: 0, failures: 0 })
    const keys = (bench.db.prepare(`SELECT task_key FROM tasks WHERE queue = 'answer' ORDER BY task_key`).all() as { task_key: string }[]).map(row => row.task_key)
    expect(keys).toEqual([answer(1090, 990, sha('a')), bench.question(900)])
    expect(ownerInbox(bench.db).map(line => line.card_id)).toEqual([901, 1092])
    expect(bench.leaseAnswer()).toMatchObject({ taskKey: bench.question(900), queue: 'answer', pr: null, head: null, leaseGen: 1 })
    expect(bench.leaseAnswer()).toMatchObject({ taskKey: answer(1090, 990, sha('a')), leaseGen: 1 })

    const live = projectionDump(bench.db)
    reduce(bench.db, 'pending', busProjections())
    expect(projectionDump(bench.db)).toBe(live)
    bench.close()
  })

  it('a question.agent stop that launch wrote with no pull request never enters answer, while another question.agent stop does', () => {
    const bench = answerBench()
    bench.started(903)
    const payload = { reason: 'question.agent', detail: 'card #903 ended with no pull request and asks: which port?', widen: [] }
    appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: CARD_STOPPED, actor: 'worker:launch:launch-1', cardId: 903, pr: null, head: null, dedupeKey: `${LAUNCH_STOP_WITH_NO_PULL_REQUEST}start-903`, payload, legacy: false })
    bench.started(904)
    bench.stopped(904, { reason: 'question.agent', detail: 'which port?' })
    bench.tick()

    const keys = (bench.db.prepare(`SELECT task_key FROM tasks WHERE queue = 'answer' ORDER BY task_key`).all() as { task_key: string }[]).map(row => row.task_key)
    expect(keys).toEqual([bench.question(904)])
    bench.close()
  })

  it('an answer round resumes the card session with the same session id', async () => {
    const bench = answerBench()
    bench.started(1093)
    bench.gitHub.open({ number: 993, review: 'failure' })
    bench.tick()

    const outcome = await bench.answer(bench.leaseAnswer()!)

    expect(outcome).toEqual({ kind: 'answered', taskKey: answer(1093, 993, sha('a')), session: CARD_SESSION, resumed: true, head: PUSHED })
    const [run] = bench.tools.runs
    expect(run!.cwd).toBe(bench.treeOf(1093))
    expect(run!.argv.slice(-3, -1)).toEqual(['--resume', CARD_SESSION])
    expect(run!.argv).not.toContain('--session-id')
    expect(eventsOf(bench.db, CARD_ANSWERED)).toEqual([{ session: CARD_SESSION, worktree: bench.treeOf(1093), resumed: true, source: 'changes', from: sha('a'), to: PUSHED, steps: SILENT_SESSION_STEPS, ...roleStampOf('answer', factoryText) }])
    expect(taskState(bench.db, answer(1093, 993, sha('a'))).state).toBe('completed')
    bench.close()
  })

  it('an answer session asks for no commit or push, and the bus commits and pushes its tree after it ends', async () => {
    const bench = answerBench()
    bench.started(1098)
    bench.gitHub.open({ number: 998, review: 'failure' })
    bench.tick()

    expect(await bench.answer(bench.leaseAnswer()!)).toMatchObject({ kind: 'answered', head: PUSHED })
    const prompt = bench.tools.runs[0]!.argv.at(-1)!
    expect(prompt).toContain('Do not commit and do not push')
    expect(prompt).not.toContain('commit and push to')
    expect(bench.tools.published).toEqual([{ branch: 'feat/card-1098', commitMessage: 'answer for #1098 on PR #998\n\nCommitted by the bus from the card\'s worktree after its answer session ended.' }])
    bench.close()
  })

  it('card.answered names the stored prompt the answer session was given', async () => {
    const bench = answerBench(true)
    bench.started(1098)
    bench.gitHub.open({ number: 998, review: 'failure' })
    bench.tick()

    expect(await bench.answer(bench.leaseAnswer()!)).toMatchObject({ kind: 'answered', head: PUSHED })
    const [answered] = eventsOf(bench.db, CARD_ANSWERED) as { prompt_sha: string, prompt_path: string }[]
    expect(readFileSync(answered!.prompt_path, 'utf8')).toBe(bench.tools.runs[0]!.argv.at(-1))
    expect(answered).not.toHaveProperty('card_body_sha')
    bench.close()
  })

  it('an answer round starts a new session only when the card session is unavailable', async () => {
    const bench = answerBench()
    bench.tools.available = false
    bench.started(1094)
    bench.gitHub.open({ number: 994, review: 'failure' })
    bench.tick()

    expect(await bench.answer(bench.leaseAnswer()!)).toMatchObject({ kind: 'answered', session: 'new-session-1', resumed: false })
    expect(bench.tools.runs[0]!.argv.slice(-3, -1)).toEqual(['--session-id', 'new-session-1'])
    expect(transcriptFile('/client-home', '/Users/eli/projects/mc-810', 'new-session-1')).toBe('/client-home/projects/-Users-eli-projects-mc-810/new-session-1.jsonl')
    bench.close()
  })

  it('a changes answer carries the findings of review.recorded', async () => {
    const bench = answerBench()
    bench.started(1095)
    bench.gitHub.open({ number: 995, review: 'failure' })
    bench.reviewed(995, ['the lease is not renewed while the session runs', 'scripts/core/queue.ts has no test for the owner stop'])
    bench.tick()
    const lease = bench.leaseAnswer()!

    expect(answerSourceOf(ANSWER_BUS.answers(bench.db), lease, bench.clock.now())).toMatchObject({ kind: 'changes', findings: ['the lease is not renewed while the session runs', 'scripts/core/queue.ts has no test for the owner stop'] })
    await bench.answer(lease)
    const prompt = bench.tools.runs[0]!.argv.at(-1)!
    expect(prompt).toContain('- the lease is not renewed while the session runs')
    expect(prompt).toContain('- scripts/core/queue.ts has no test for the owner stop')
    bench.close()
  })

  it('an answer leased before its verdict is recorded does not answer an older verdict', async () => {
    const bench = answerBench()
    bench.started(1096)
    appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: REVIEW_RECORDED, actor: 'worker:review:reviewer-1', cardId: 1096, pr: 996, head: sha('b'), dedupeKey: `${REVIEW_RECORDED}:996:older`, payload: { head: sha('b'), verdict: 'changes', reviewer_session: 'reviewer-1', findings: ['the finding of the older verdict'] }, legacy: false })
    bench.gitHub.open({ number: 996, review: 'failure' })
    bench.tick()
    const sources: AnswerRequest['source'][] = []
    const answerer = vi.fn<Answerer>(async (request) => {
      sources.push(request.source)
      return { session: CARD_SESSION, resumed: true, before: sha('a'), after: PUSHED, owner: null }
    })
    const trees: CardTreeTools = { home: bench.home, exists: existsSync, branchOf: pr => `feat/card-${pr + 100}`, recreate: () => {}, bringTo: () => {} }
    const node = new AnswerNodeOnFakeStore(ANSWER_WIRING, { liveSession: () => null, silentMs: SILENT_MS, db: bench.db, answerer, ownerMerges: () => OWNER_MERGES, clock: bench.clock.now, session: 'node-1', cardText: () => null, mode: 'live', env: {}, trees })
    const once = async (): Promise<void> => {
      const controller = new AbortController()
      await node.run({ pause: async () => controller.abort(), signal: controller.signal })
    }
    vi.spyOn(console, 'log').mockImplementation(() => {})

    await once()

    expect(answerer).not.toHaveBeenCalled()
    expect(eventsOf(bench.db, TASK_RELEASED)).toEqual([expect.objectContaining({ task_key: answer(1096, 996, sha('a')), reason: VERDICT_NOT_RECORDED })])
    expect(taskState(bench.db, answer(1096, 996, sha('a')))).toMatchObject({ state: 'queued', failures: 0 })

    bench.reviewed(996, ['the finding of the verdict on this head'])
    bench.tick()
    await once()

    expect(sources).toEqual([expect.objectContaining({ kind: 'changes', findings: ['the finding of the verdict on this head'] })])
    bench.close()
  })

  const admitBody = (bench: ReturnType<typeof answerBench>, cardId: number, bodySha: string): void => {
    appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'policy', cardId, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${cardId}:${bodySha}`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${cardId}-${bodySha}`, bodySha }, legacy: false })
  }
  const WIDEN = ['scripts/core/lease.ts', 'scripts/tests/bus/lease.test.ts']
  const askToWiden = (bench: ReturnType<typeof answerBench>, cardId: number, widen: unknown = WIDEN): void => {
    bench.started(cardId)
    bench.stopped(cardId, { reason: 'question.agent', detail: 'the lease query must admit a card with no pull request', widen, touches: ['scripts/core/queue.ts'] })
  }
  const answerTaskCount = (bench: ReturnType<typeof answerBench>): number => Number((bench.db.prepare(`SELECT count(*) AS n FROM tasks WHERE queue = 'answer'`).get() as { n: number }).n)

  it('a stop asking to widen to the security invariants opens the wait for the owner, with no decision named', () => {
    const bench = answerBench()
    askToWiden(bench, 911, ['scripts/core/lease.ts', SECURITY_INVARIANTS])
    bench.tick()

    expect(eventsOf(bench.db, OWNER_WAIT_OPENED)).toEqual([expect.not.objectContaining({ decision: expect.anything() as unknown })])
    expect(eventsOf(bench.db, OWNER_WAIT_OPENED)).toEqual([expect.objectContaining({ need: 'command', card: 911 })])
    bench.close()
  })

  it('a stop asking for a file in touches enqueues no answer and opens a window wait', () => {
    const bench = answerBench()
    askToWiden(bench, 910)
    bench.tick()
    bench.tick()

    expect(answerTaskCount(bench)).toBe(0)
    expect(bench.leaseAnswer()).toBeNull()
    expect(admitCommandOf(910, 'lane-a')).toBe('pnpm intake --admit <parking>/lane-a/910.md')
    expect(eventsOf(bench.db, OWNER_WAIT_OPENED)).toEqual([{ id: 'Q1', need: 'command', text: expect.stringContaining('card #910 asks to widen its touches: the lease query must admit a card with no pull request'), command: 'pnpm intake --admit <parking>/lane-a/910.md', card: 910, decision: WIDEN_DECIDED_BY_THE_WINDOW, question: expect.objectContaining({ kind: 'outside-touches', decision: WIDEN_DECIDED_BY_THE_WINDOW }), lift: { on: ['amend', 'decision'] } }])
    reduce(bench.db, 'pending', busProjections())
    expect(bench.db.prepare('SELECT id, need, command, card_id, state FROM owner_waits').all().map(row => ({ ...row }))).toEqual([{ id: 'Q1', need: 'command', command: 'pnpm intake --admit <parking>/lane-a/910.md', card_id: 910, state: 'open' }])
    bench.close()
  })

  const admitCard = (bench: ReturnType<typeof answerBench>, cardId: number, touches: string[], bodySha: string, who = 'shift'): number => {
    const text = `card: #${cardId} card-${cardId} [implement/netwatch/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-${cardId}\ntouches: ${touches.join(', ')}\ncontinue: stop\nwho: ${who}\n\nAnswer it.\n`
    appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${cardId}:${bodySha}`, payload: { card: `#${cardId}`, lane: 'lane-a', text, textSha: textSha(text), bodySha }, legacy: false })
    return Number((bench.db.prepare('SELECT max(id) AS id FROM events').get() as { id: number }).id)
  }

  it('after the amend the answer of a touches stop continues', async () => {
    const bench = answerBench()
    askToWiden(bench, 911)
    bench.tick()
    const admission = admitCard(bench, 911, ['scripts/core/queue.ts', ...WIDEN], 'cccc3333')
    bench.tick()

    const lease = bench.leaseAnswer()!
    expect(lease).toMatchObject({ cardId: 911, taskKey: expect.stringMatching(/:card-body-cccc3333:stop-\d+$/) })
    expect(await bench.answer(lease)).toMatchObject({ kind: 'answered', session: CARD_SESSION })
    expect(bench.tools.runs[0]!.argv.at(-1)).toContain(`The touches are widened: ${WIDEN.join(', ')}, by the window's amend of the card.`)
    expect(eventsOf(bench.db, SCOPE_WIDENED)).toEqual([{ paths: WIDEN, admission, detail: 'the lease query must admit a card with no pull request' }])
    expect(eventsOf(bench.db, OWNER_WAIT_OPENED)).toHaveLength(1)
    bench.close()
  })

  it('an admission that does not add the widened paths holds the answer for the window again', async () => {
    const bench = answerBench()
    askToWiden(bench, 913, ['scripts/core/lease.ts', 'eslint.config.mjs'])
    bench.tick()
    admitCard(bench, 913, ['scripts/core/queue.ts', 'scripts/core/lease.ts'], 'eeee5555')
    bench.tick()

    expect(await bench.answer(bench.leaseAnswer()!)).toMatchObject({ kind: 'stopped', reason: 'question.agent', detail: expect.stringContaining('eslint.config.mjs not in the touches or creates the card was admitted with') })
    expect(eventsOf(bench.db, CARD_STOPPED).at(-1)).toMatchObject({ widen: ['eslint.config.mjs'] })
    expect(bench.tools.runs).toHaveLength(0)
    expect(eventsOf(bench.db, SCOPE_WIDENED)).toEqual([])
    bench.tick()

    expect(bench.leaseAnswer()).toBeNull()
    expect(eventsOf(bench.db, OWNER_WAIT_OPENED)).toHaveLength(2)
    bench.close()
  })

  it('a widen onto an owner path stops as question.owner even after the amend', async () => {
    const bench = answerBench()
    bench.started(914)
    bench.stopped(914, { reason: 'question.agent', detail: 'the ladder must know the answer queue', widen: ['.claude/settings.json'], touches: ['scripts/core/queue.ts'] })
    bench.tick()
    admitCard(bench, 914, ['scripts/core/queue.ts', '.claude/settings.json'], 'ffff6666')
    bench.tick()

    expect(await bench.answer(bench.leaseAnswer()!)).toMatchObject({ kind: 'stopped', reason: 'question.owner', detail: expect.stringContaining('.claude/settings.json is an owner path') })
    expect(bench.tools.runs).toHaveLength(0)
    expect(ownerInbox(bench.db).map(line => line.card_id)).toEqual([914])
    expect(eventsOf(bench.db, OWNER_WAIT_OPENED).at(-1)).toEqual({ id: 'Q2', need: 'decision', text: 'card #914 asks: .claude/settings.json is an owner path: the ladder must know the answer queue', command: cardDecisionCommand(914), card: 914, question: expect.objectContaining({ kind: 'owner-kept-decision', card: 914 }), lift: { on: ['decision', 'amend'] } })
    bench.close()
  })

  it('the same question twice in a row stops the card for the owner and enqueues no second answer', async () => {
    const bench = answerBench()
    const repeated = 'which reader owns the session id?'
    bench.tools.heads = [sha('a'), sha('a')]
    bench.started(921)
    bench.stopped(921, { reason: 'question.agent', detail: repeated })
    bench.tick()
    const lease = bench.leaseAnswer()!
    bench.tools.during = () => writeFileSync(ownerQuestionPath(bench.answers, CARD_SESSION, lease.leaseGen), writtenQuestion(repeated))
    expect(await bench.answer(lease)).toMatchObject({ kind: 'stopped', reason: QUESTION_OWNER, detail: repeated })
    bench.tick()
    bench.tick()

    expect(answerTaskCount(bench)).toBe(1)
    expect(bench.leaseAnswer()).toBeNull()
    expect(eventsOf(bench.db, OWNER_WAIT_OPENED)).toEqual([expect.objectContaining({ need: 'decision', text: questionAskedTwiceLine(921, repeated), command: cardDecisionCommand(921), card: 921 })])
    bench.close()
  })

  it('two question.agent stops in a row with one question enqueue no second answer', () => {
    const bench = answerBench()
    const repeated = 'which reader owns the session id?'
    bench.started(921)
    bench.stopped(921, { reason: 'question.agent', detail: repeated })
    bench.stopped(921, { reason: 'question.agent', detail: repeated, round: 2 })
    bench.tick()
    bench.tick()

    expect(bench.leaseAnswer()).toBeNull()
    expect(eventsOf(bench.db, OWNER_WAIT_OPENED)).toEqual([expect.objectContaining({ need: 'command', text: expect.stringContaining('card #921 asked the same question twice in a row'), command: admitCommandOf(921, 'lane-a'), card: 921 })])

    admitBody(bench, 921, 'dddd4444')
    bench.tick()
    expect(bench.leaseAnswer()).toMatchObject({ cardId: 921, taskKey: expect.stringMatching(/:card-body-dddd4444:stop-\d+$/) })
    bench.close()
  })

  it('a different question after a held touches stop is answered without a second wait', () => {
    const bench = answerBench()
    askToWiden(bench, 922)
    bench.tick()
    bench.stopped(922, { reason: 'question.agent', detail: 'a question of its own' })
    bench.tick()

    expect(taskState(bench.db, bench.question(922)).state).toBe('queued')
    expect(eventsOf(bench.db, OWNER_WAIT_OPENED)).toHaveLength(1)
    bench.close()
  })

  it('a question stopped at a head the poller has not seen yet is queued again once the pull request reaches it', () => {
    const bench = answerBench()
    bench.gitHub.open({ number: 990 })
    bench.tick()
    bench.stopped(1090, { reason: 'question.agent', detail: 'pushed and stopped before the poll' }, 990, sha('b'))
    bench.tick()
    bench.tick()
    expect(taskState(bench.db, bench.question(1090, 990, sha('a'))).state).toBe('queued')

    bench.gitHub.open({ number: 990, head: sha('b') })
    bench.tick()
    bench.tick()

    expect(taskState(bench.db, bench.question(1090, 990, sha('a'))).state).toBe('superseded')
    expect(taskState(bench.db, bench.question(1090, 990, sha('b'))).state).toBe('queued')
    expect(bench.leaseAnswer()).toMatchObject({ taskKey: bench.question(1090, 990, sha('b')), head: sha('b') })
    bench.close()
  })

  it('a second question on the same card and head is answered', async () => {
    const bench = answerBench()
    bench.tools.heads = [sha('a'), PUSHED, PUSHED, sha('f')]
    bench.started(920)
    bench.stopped(920, { reason: 'question.agent', detail: 'which reader owns the session id?' })
    bench.tick()
    const first = bench.question(920)
    expect(await bench.answer(bench.leaseAnswer()!)).toMatchObject({ kind: 'answered', taskKey: first })

    bench.stopped(920, { reason: 'question.agent', detail: 'and which one owns the lease?' })
    bench.tick()
    const second = bench.question(920)
    expect(second).not.toBe(first)
    expect(await bench.answer(bench.leaseAnswer()!)).toMatchObject({ kind: 'answered', taskKey: second })
    expect(eventsOf(bench.db, CARD_ANSWERED)).toHaveLength(2)

    bench.stopped(920, { reason: 'question.agent', detail: 'and which one owns the lease?' })
    bench.tick()
    const leased = bench.leaseAnswer()
    expect(leased?.taskKey).not.toContain(':stop-')
    expect(leased).toMatchObject({ taskKey: `answer:920:-:${sha('f')}`, pr: null, head: sha('f') })
    expect(bench.leaseAnswer()).toBeNull()
    bench.close()
  })

  it('a second question on the same card and head is answered when the card has a pull request', async () => {
    const bench = answerBench()
    bench.tools.heads = [sha('a'), sha('a'), sha('a'), PUSHED]
    bench.started(1080)
    bench.gitHub.open({ number: 980 })
    bench.tick()
    bench.stopped(1080, { reason: 'question.agent', detail: 'the first question' }, 980, sha('a'))
    bench.tick()
    const first = bench.question(1080, 980, sha('a'))
    expect(await bench.answer(bench.leaseAnswer()!)).toMatchObject({ kind: 'denied', taskKey: first, denial: { reason: 'left_nothing' } })

    bench.started(1080, 'card-session-2')
    bench.stopped(1080, { reason: 'question.agent', detail: 'the second question' }, 980, sha('a'))
    bench.tick()
    const second = bench.question(1080, 980, sha('a'))
    expect(second).not.toBe(first)
    expect(await bench.answer(bench.leaseAnswer()!)).toMatchObject({ kind: 'answered', taskKey: first, session: 'card-session-2', head: PUSHED })
    bench.gitHub.open({ number: 980, head: PUSHED })

    bench.tick()
    expect(bench.leaseAnswer()).toBeNull()
    const live = projectionDump(bench.db)
    reduce(bench.db, 'pending', busProjections())
    expect(projectionDump(bench.db)).toBe(live)
    bench.close()
  })

  it('an amend on the same head queues a new answer task', async () => {
    const bench = answerBench()
    bench.tools.heads = [sha('a'), sha('a')]
    const admit = (bodySha: string): void => {
      appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'policy', cardId: 1146, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:1146:${bodySha}`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: `admission-1146-${bodySha}`, bodySha }, legacy: false })
    }
    const answerTasks = (state: string): string[] => (bench.db.prepare(`SELECT task_key FROM tasks WHERE queue = 'answer' AND state = ? ORDER BY task_key`).all(state) as { task_key: string }[]).map(row => row.task_key)
    bench.started(1146)
    admit('aaaa1111')
    bench.gitHub.open({ number: 1046, review: 'failure' })
    bench.tick()
    const asking = bench.leaseAnswer()!
    expect(asking.taskKey).toBe(`${answer(1146, 1046, sha('a'))}:card-body-aaaa1111`)
    completeTask(bench.db, cardTransitions(), bench.clock.now().toISOString(), asking, [{ ts: bench.clock.now().toISOString(), type: CARD_STOPPED, actor: asking.actor, cardId: 1146, pr: 1046, head: sha('a'), dedupeKey: `${CARD_STOPPED}:${asking.taskKey}:${asking.leaseGen}`, payload: { reason: 'question.agent', detail: 'widen touches to the worker test' }, legacy: false }])
    bench.tick()
    expect(await bench.answer(bench.leaseAnswer()!)).toMatchObject({ kind: 'denied', denial: { reason: 'left_nothing' } })
    bench.tick()
    expect(answerTasks('queued')).toEqual([expect.stringContaining(':card-body-aaaa1111:stop-')])

    admit('bbbb2222')
    bench.tick()

    expect(answerTasks('queued')).toEqual([expect.stringMatching(new RegExp(`^${answer(1146, 1046, sha('a'))}:card-body-bbbb2222:stop-\\d+$`))])
    const live = projectionDump(bench.db)
    reduce(bench.db, 'pending', busProjections())
    expect(projectionDump(bench.db)).toBe(live)
    bench.close()
  })

  const liveAnswerTasks = (bench: ReturnType<typeof answerBench>): { task_key: string, state: string }[] =>
    bench.db.prepare(`SELECT task_key, state FROM tasks WHERE queue = 'answer' AND state IN ('queued', 'leased') ORDER BY task_key`).all() as { task_key: string, state: string }[]

  it('an amend while the answer task of the older card body is still queued leaves exactly one live answer task, keyed by the new body', () => {
    const bench = answerBench()
    bench.started(1146)
    admitBody(bench, 1146, 'aaaa1111')
    bench.gitHub.open({ number: 1046, review: 'failure' })
    bench.tick()
    expect(liveAnswerTasks(bench)).toEqual([{ task_key: `${answer(1146, 1046, sha('a'))}:card-body-aaaa1111`, state: 'queued' }])

    admitBody(bench, 1146, 'bbbb2222')
    bench.tick()

    expect(liveAnswerTasks(bench)).toEqual([{ task_key: `${answer(1146, 1046, sha('a'))}:card-body-bbbb2222`, state: 'queued' }])
    expect(taskState(bench.db, `${answer(1146, 1046, sha('a'))}:card-body-aaaa1111`).state).toBe('superseded')
    const live = projectionDump(bench.db)
    reduce(bench.db, 'pending', busProjections())
    expect(projectionDump(bench.db)).toBe(live)
    bench.close()
  })

  it('an admission that arrives while a plain-key answer task is leased keeps that lease and opens no second answer task', () => {
    const bench = answerBench()
    bench.started(1147)
    bench.gitHub.open({ number: 1047, review: 'failure' })
    bench.tick()
    const leased = bench.leaseAnswer()!
    expect(leased.taskKey).toBe(answer(1147, 1047, sha('a')))

    admitBody(bench, 1147, 'cccc3333')
    bench.tick()

    expect(liveAnswerTasks(bench)).toEqual([{ task_key: answer(1147, 1047, sha('a')), state: 'leased' }])
    const live = projectionDump(bench.db)
    reduce(bench.db, 'pending', busProjections())
    expect(projectionDump(bench.db)).toBe(live)
    bench.close()
  })

  it('an answer task whose key carries a card body is withdrawn when its pull request closes', () => {
    const bench = answerBench()
    bench.started(1148)
    admitBody(bench, 1148, 'dddd4444')
    bench.gitHub.open({ number: 1048, review: 'failure' })
    bench.tick()
    const key = `${answer(1148, 1048, sha('a'))}:card-body-dddd4444`
    expect(taskState(bench.db, key).state).toBe('queued')

    bench.gitHub.close(1048, false)
    bench.tick()

    expect(taskState(bench.db, key).state).toBe('withdrawn')
    expect(liveAnswerTasks(bench)).toEqual([])
    bench.close()
  })

  it('a question.agent stop on a card with an admitted body keeps one live answer task keyed by its card body', () => {
    const bench = answerBench()
    bench.started(1149)
    admitBody(bench, 1149, 'eeee5555')
    bench.stopped(1149, { reason: 'question.agent', detail: 'which reader owns the lease?' })
    bench.tick()
    const { stop } = bench.db.prepare(`SELECT max(id) AS stop FROM events WHERE type = '${CARD_STOPPED}' AND card_id = 1149`).get() as { stop: number }
    const key = `${answer(1149)}:card-body-eeee5555:stop-${stop}`
    expect(liveAnswerTasks(bench)).toEqual([{ task_key: key, state: 'queued' }])

    bench.tick()

    expect(liveAnswerTasks(bench)).toEqual([{ task_key: key, state: 'queued' }])
    const live = projectionDump(bench.db)
    reduce(bench.db, 'pending', busProjections())
    expect(projectionDump(bench.db)).toBe(live)
    bench.close()
  })

  it('a card with changes on its head and a question.agent stop gets one answer task, not two', () => {
    const bench = answerBench()
    bench.gitHub.open({ number: 990, review: 'failure' })
    bench.started(1090)
    bench.stopped(1090, { reason: 'question.agent', detail: 'which reader owns the session id?' }, 990, sha('a'))
    bench.tick()

    const queued = (bench.db.prepare(`SELECT task_key FROM tasks WHERE queue = 'answer' AND state = 'queued'`).all() as { task_key: string }[]).map(row => row.task_key)
    expect(queued).toEqual([bench.question(1090, 990, sha('a'))])
    bench.close()
  })

  it('a red CI on the head of a card PR queues one answer task with the failed checks', async () => {
    const bench = answerBench()
    bench.started(1101)
    bench.gitHub.open({ number: 1001, required: 'failure', failed: ['lint', 'vitest (1/2)'] })
    bench.tick()
    bench.tick()

    const queued = (bench.db.prepare(`SELECT task_key FROM tasks WHERE queue = 'answer'`).all() as { task_key: string }[]).map(row => row.task_key)
    expect(queued).toEqual([answer(1101, 1001, sha('a'))])
    const lease = bench.leaseAnswer()!
    expect(answerSourceOf(ANSWER_BUS.answers(bench.db), lease, bench.clock.now())).toMatchObject({ kind: 'ci', failedChecks: ['lint', 'vitest (1/2)'] })

    expect(await bench.answer(lease)).toMatchObject({ kind: 'answered', taskKey: answer(1101, 1001, sha('a')), head: PUSHED })
    expect(bench.tools.runs[0]!.argv.at(-1)).toContain('The failed checks: lint, vitest (1/2).')
    expect(eventsOf(bench.db, CARD_ANSWERED)).toEqual([{ session: CARD_SESSION, worktree: bench.treeOf(1101), resumed: true, source: 'ci', from: sha('a'), to: PUSHED, reentry: true, steps: SILENT_SESSION_STEPS, ...roleStampOf('answer', factoryText) }])
    bench.tick()
    expect(bench.leaseAnswer()).toBeNull()
    bench.close()
  })

  it('a red CI on the PR of a who: window card enqueues no answer task', () => {
    const bench = answerBench()
    bench.started(1105)
    admitCard(bench, 1105, ['scripts/core/queue.ts'], 'dddd4444', 'window')
    bench.gitHub.open({ number: 1005, required: 'failure', failed: ['lint'] })
    bench.started(1106)
    admitCard(bench, 1106, ['scripts/core/queue.ts'], 'eeee5555')
    bench.gitHub.open({ number: 1006, required: 'failure', failed: ['lint'] })
    bench.tick()
    bench.tick()

    const queued = (bench.db.prepare(`SELECT card_id FROM tasks WHERE queue = 'answer'`).all() as { card_id: number }[]).map(row => row.card_id)
    expect(queued).toEqual([1106])
    bench.close()
  })

  it('a changes verdict outranks a red CI on the same head', () => {
    const bench = answerBench()
    bench.started(1104)
    bench.gitHub.open({ number: 1004, review: 'failure', required: 'failure', failed: ['lint'] })
    bench.reviewed(1004, ['the lease is not renewed while the session runs'])
    bench.tick()
    bench.tick()

    const queued = (bench.db.prepare(`SELECT task_key FROM tasks WHERE queue = 'answer'`).all() as { task_key: string }[]).map(row => row.task_key)
    const verdict = (bench.db.prepare(`SELECT max(id) AS id FROM events WHERE type = '${REVIEW_RECORDED}' AND pr = 1004`).get() as { id: number }).id
    expect(queued).toEqual([`${answer(1104, 1004, sha('a'))}:act-${answerActionOf(verdict)}`])
    expect(answerSourceOf(ANSWER_BUS.answers(bench.db), bench.leaseAnswer()!, bench.clock.now())).toMatchObject({ kind: 'changes', findings: ['the lease is not renewed while the session runs'] })
    bench.close()
  })

  it('a pending CI queues no answer', () => {
    const bench = answerBench()
    bench.started(1102)
    bench.gitHub.open({ number: 1002, required: 'pending', failed: ['lint'] })
    bench.started(1103)
    bench.gitHub.open({ number: 1003, required: 'success' })
    bench.tick()

    expect(bench.db.prepare(`SELECT task_key FROM tasks WHERE queue = 'answer'`).all()).toEqual([])
    expect(bench.leaseAnswer()).toBeNull()
    bench.close()
  })

  it('a stop suffix on a review, merge or update task key fails the identity check', () => {
    const bench = answerBench()
    const foldEnqueued = busProjections().incremental.find(projection => projection.table === 'tasks')!.folds[TASK_ENQUEUED]!
    const stored = (queue: string, suffix: string): StoredEvent => {
      const key = `${taskKey({ queue: queue as Queue, cardId: 1090, pr: 990, head: sha('a') })}${suffix}`
      return { id: 1, ts: '2026-10-10T00:00:00.000Z', type: TASK_ENQUEUED, card_id: 1090, pr: 990, head: sha('a'), dedupe_key: `${TASK_ENQUEUED}:${key}`, payload: JSON.stringify({ task_key: key, queue }) }
    }
    for (const queue of ['review', 'merge', 'update'])
      expect(() => foldEnqueued(bench.db, stored(queue, ':stop-9'))).toThrow(Rejection)
    foldEnqueued(bench.db, stored('answer', ':stop-9'))
    expect(bench.db.prepare('SELECT task_key FROM tasks WHERE card_id = 1090').all().map(row => row.task_key)).toEqual([`${answer(1090, 990, sha('a'))}:stop-9`])
    bench.close()
  })

  it('a card with an open pull request and changes on its current head gets an answer task within two ticks in any card state', async () => {
    const bench = answerBench()
    const ownerQuestion = 'the finding asks for a change to architecture/owner-merges.md'
    bench.tools.heads = [sha('a'), sha('a')]
    bench.started(1142)
    bench.gitHub.open({ number: 1042, review: 'failure' })
    bench.tick()
    const lease = bench.leaseAnswer()!
    bench.tools.during = () => writeFileSync(ownerQuestionPath(bench.answers, CARD_SESSION, lease.leaseGen), writtenQuestion(ownerQuestion, ON_THE_OWNERS_FILE))
    expect(await bench.answer(lease)).toMatchObject({ kind: 'stopped', reason: 'question.owner' })

    const states: Record<number, () => void> = {
      1140: () => bench.started(1140),
      1141: () => bench.stopped(1141, { reason: 'question.owner', detail: 'may the card touch architecture/owner-merges.md?' }),
      1143: () => bench.stopped(1143, { reason: 'fault', detail: 'the chain fell' }),
      1144: () => bench.stopped(1144, { reason: 'question.agent', detail: 'which reader owns the session id?' }, 1044, sha('a')),
    }
    for (const [cardId, state] of Object.entries(states)) {
      state()
      bench.gitHub.open({ number: Number(cardId) - 100, review: 'failure' })
    }
    recordDecision(bench.db, { ts: bench.clock.now().toISOString(), decisionId: 84, text: '#1141 and #1142 may go on', cards: [1141, 1142] })
    bench.tick()
    bench.tick()

    const tasked = (bench.db.prepare(`SELECT DISTINCT card_id FROM tasks WHERE queue = 'answer' AND state = 'queued' AND head = ? ORDER BY card_id`).all(sha('a')) as { card_id: number }[]).map(row => row.card_id)
    expect(tasked).toEqual([1140, 1141, 1142, 1143, 1144])
    expect(taskState(bench.db, answer(1142, 1042, sha('a')))).toMatchObject({ state: 'queued', failures: 0 })
    expect(ownerInbox(bench.db)).toEqual([])
    bench.close()
  })

  it('repeated ticks set no second task on the same head', async () => {
    const bench = answerBench()
    bench.tools.heads = [sha('a'), sha('a')]
    bench.started(1150)
    bench.gitHub.open({ number: 1050, review: 'failure' })
    bench.tick()
    expect(await bench.answer(bench.leaseAnswer()!)).toMatchObject({ kind: 'denied', denial: { reason: 'left_nothing' } })
    bench.started(1151)
    bench.stopped(1151, { reason: 'question.agent', detail: 'which reader owns the session id?' }, 1051, sha('a'))
    bench.gitHub.open({ number: 1051, review: 'failure' })
    for (let tick = 0; tick < 4; tick++)
      bench.tick()

    const live = (bench.db.prepare(`SELECT task_key FROM tasks WHERE queue = 'answer' AND state IN ('queued', 'leased') ORDER BY task_key`).all() as { task_key: string }[]).map(row => row.task_key)
    expect(live).toEqual([answer(1150, 1050, sha('a')), bench.question(1151, 1051, sha('a'))])
    expect(bench.db.prepare(`SELECT count(*) AS n FROM tasks WHERE queue = 'answer'`).get()).toEqual({ n: 2 })
    expect(eventsOf(bench.db, 'task.failed')).toMatchObject([{ reason: 'left_nothing', next: 'queued' }])
    bench.close()
  })

  it('an answer that leaves no new head is set again, never counts toward the round limit, and only the failure cap stops it with a board.alarm and no owner wait', async () => {
    const bench = answerBench()
    bench.tools.heads = Array.from({ length: 2 * REVIEW_ROUNDS }, () => sha('a'))
    bench.started(1160)
    bench.gitHub.open({ number: 1060, review: 'failure' })
    bench.tick()
    const key = answer(1160, 1060, sha('a'))

    for (let failure = 1; failure < REVIEW_ROUNDS; failure++) {
      expect(await bench.answer(bench.leaseAnswer()!)).toMatchObject({ kind: 'denied', taskKey: key, denial: { reason: 'left_nothing' }, next: 'queued' })
      bench.tick()
      bench.tick()
      expect(taskState(bench.db, key)).toMatchObject({ state: 'queued', failures: failure })
    }
    expect(await bench.answer(bench.leaseAnswer()!)).toMatchObject({ kind: 'denied', taskKey: key, denial: { reason: 'left_nothing' }, next: 'stopped' })

    expect(eventsOf(bench.db, BOARD_ALARM)).toEqual([expect.objectContaining({ reason: 'fault', failures: FAILURES_TO_STOP })])
    expect(ownerInbox(bench.db)).toEqual([])
    bench.tick()
    expect(bench.leaseAnswer()).toBeNull()
    const live = projectionDump(bench.db)
    reduce(bench.db, 'pending', busProjections())
    expect(projectionDump(bench.db)).toBe(live)
    bench.close()
  })

  it('an open owner question raised after an empty answer reaches the owner inbox while the retry stays queued', async () => {
    const bench = answerBench()
    bench.tools.heads = [sha('a'), sha('a')]
    bench.started(1180)
    bench.gitHub.open({ number: 1080, review: 'failure' })
    bench.tick()
    const key = answer(1180, 1080, sha('a'))
    expect(await bench.answer(bench.leaseAnswer()!)).toMatchObject({ kind: 'denied', taskKey: key, denial: { reason: 'left_nothing' } })
    bench.stopped(1180, { reason: 'question.owner', detail: 'may the card touch architecture/owner-merges.md?' }, 1080, sha('a'))
    bench.tick()
    bench.tick()

    expect(taskState(bench.db, key).state).toBe('queued')
    expect(eventsOf(bench.db, TASK_REQUEUED)).toEqual([])
    expect(ownerInbox(bench.db).map(line => line.card_id)).toEqual([1180])
    bench.close()
  })

  it('an owner decision naming a card stopped on question.owner returns its pull request to the answer queue on its current head, and its answer folds without a rejection', async () => {
    const bench = answerBench()
    bench.tools.heads = [sha('a'), sha('a'), sha('a'), PUSHED]
    bench.started(1170)
    bench.gitHub.open({ number: 1070, review: 'failure' })
    bench.tick()
    const key = answer(1170, 1070, sha('a'))
    const lease = bench.leaseAnswer()!
    bench.tools.during = () => writeFileSync(ownerQuestionPath(bench.answers, CARD_SESSION, lease.leaseGen), writtenQuestion('may the card touch architecture/owner-merges.md?', ON_THE_OWNERS_FILE))
    expect(await bench.answer(lease)).toMatchObject({ kind: 'stopped', taskKey: key, reason: 'question.owner' })
    bench.tick()
    expect(taskState(bench.db, key).state).toBe('completed')
    expect(bench.db.prepare('SELECT state FROM cards WHERE card_id = 1170').get()).toEqual({ state: 'stopped' })

    recordDecision(bench.db, { ts: bench.clock.now().toISOString(), decisionId: 95, text: 'the card may touch architecture/owner-merges.md', cards: [1170] })
    bench.tick()

    expect(taskState(bench.db, key)).toMatchObject({ state: 'queued' })
    expect(bench.db.prepare('SELECT state FROM cards WHERE card_id = 1170').get()).toEqual({ state: 'in_review' })
    const released = bench.leaseAnswer()!
    expect(released).toMatchObject({ taskKey: key, pr: 1070, head: sha('a') })

    bench.tools.during = () => {}
    expect(await bench.answer(released)).toMatchObject({ kind: 'answered', head: PUSHED })
    bench.tick()
    expect(reduce(bench.db, 'pending', busProjections())).toMatchObject({ rejected: 0 })
    expect(eventsOf(bench.db, REJECTED)).toEqual([])
    expect(bench.db.prepare('SELECT state FROM cards WHERE card_id = 1170').get()).toEqual({ state: 'in_review' })
    bench.close()
  })

  it('the merge of a card that blocks a card stopped on an owner question answers it', async () => {
    const bench = answerBench()
    bench.tools.heads = [sha('a'), sha('a'), sha('a'), PUSHED]
    bench.started(1170)
    bench.gitHub.open({ number: 1070, review: 'failure' })
    bench.tick()
    const key = answer(1170, 1070, sha('a'))
    const lease = bench.leaseAnswer()!
    bench.tools.during = () => writeFileSync(ownerQuestionPath(bench.answers, CARD_SESSION, lease.leaseGen), writtenQuestion('may the card touch architecture/owner-merges.md?', ON_THE_OWNERS_FILE))
    expect(await bench.answer(lease)).toMatchObject({ kind: 'stopped', taskKey: key, reason: 'question.owner' })
    bench.tick()
    const blocksTheStoppedCard = '#1171 adopt-mode [implement/netwatch/S/cheap/auto] · depends — · blocks #1170'
    appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'worker:intake:window', cardId: 1171, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:1171`, payload: { card: blocksTheStoppedCard, lane: null, decision: 'auto', contour: 'cheap', depends: [] }, legacy: false })
    bench.startLine({ task: '1171', card: { id: 1171, line: blocksTheStoppedCard, blocks: [1170] } })
    bench.gitHub.open({ number: 1071 })
    bench.tick()
    expect(taskState(bench.db, key).state).toBe('completed')
    expect(ownerInbox(bench.db).map(line => line.card_id)).toEqual([1170])

    bench.gitHub.close(1071, true)
    bench.tick()
    bench.tick()

    expect(ownerInbox(bench.db)).toEqual([])
    const released = bench.leaseAnswer()!
    expect(released).toMatchObject({ cardId: 1170, pr: 1070, head: sha('a') })
    bench.tools.during = () => {}
    expect(await bench.answer(released)).toMatchObject({ kind: 'answered', head: PUSHED })
    bench.tick()
    expect(bench.db.prepare(`SELECT card_id FROM events WHERE type = '${CARD_ANSWERED}'`).all()).toEqual([{ card_id: 1170 }])
    expect(eventsOf(bench.db, REJECTED)).toEqual([])
    bench.close()
  })

  it('a card stopped on an owner question stays stopped when a card that does not block it merges', () => {
    const bench = answerBench()
    bench.started(1170)
    bench.stopped(1170, { reason: 'question.owner', detail: 'which way?' }, 1070, sha('a'))
    appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'worker:intake:window', cardId: 1171, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:1171`, payload: { card: '#1171 other [implement/netwatch/S/cheap/auto] · depends #1170 · blocks #11700', lane: null, decision: 'auto', contour: 'cheap', depends: [1170] }, legacy: false })
    bench.gitHub.open({ number: 1071 })
    bench.tick()
    bench.gitHub.close(1071, true)
    bench.tick()
    expect(ownerInbox(bench.db).map(line => line.card_id)).toEqual([1170])
    bench.close()
  })

  it('a card stopped on an owner question stays in the owner inbox until every card that blocks it has merged, then enters the answer queue', () => {
    const bench = answerBench()
    bench.started(1170)
    bench.stopped(1170, { reason: 'question.owner', detail: 'may the card touch architecture/owner-merges.md?' }, 1070, sha('a'))
    bench.gitHub.open({ number: 1070, review: 'failure' })
    for (const [blocker, blocks] of [[1171, '#1170'], [1172, '#1170 (1170a)']] as const) {
      appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'worker:intake:window', cardId: blocker, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${blocker}`, payload: { card: `#${blocker} part-${blocker} [implement/netwatch/S/cheap/auto] · depends — · blocks ${blocks}`, lane: null, decision: 'auto', contour: 'cheap', depends: [] }, legacy: false })
      bench.gitHub.open({ number: blocker - 100 })
    }
    bench.tick()
    const answerTasks = (): unknown[] => bench.db.prepare(`SELECT task_key FROM tasks WHERE queue = 'answer' AND card_id = 1170 AND state = 'queued'`).all()
    expect(answerTasks()).toEqual([])

    bench.gitHub.close(1071, true)
    bench.tick()
    bench.tick()
    expect(ownerInbox(bench.db).map(line => line.card_id)).toEqual([1170])
    expect(answerTasks()).toEqual([])

    bench.gitHub.close(1072, true)
    bench.tick()
    bench.tick()
    expect(ownerInbox(bench.db)).toEqual([])
    expect(answerTasks()).toEqual([{ task_key: answer(1170, 1070, sha('a')) }])
    bench.close()
  })

  it('a card stopped on an owner question stays stopped when every card that blocks it merged before the stop', () => {
    const bench = answerBench()
    bench.started(1170)
    appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'worker:intake:window', cardId: 1171, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:1171`, payload: { card: '#1171 earlier [implement/netwatch/S/cheap/auto] · depends — · blocks #1170', lane: null, decision: 'auto', contour: 'cheap', depends: [] }, legacy: false })
    bench.gitHub.open({ number: 1071 })
    bench.tick()
    bench.gitHub.close(1071, true)
    bench.tick()
    bench.tick()
    bench.stopped(1170, { reason: 'question.owner', detail: 'which way?' }, 1070, sha('a'))
    bench.tick()
    expect(ownerInbox(bench.db).map(line => line.card_id)).toEqual([1170])
    bench.close()
  })

  it('a card re-admitted with a line that no longer blocks the stopped card does not hold its owner question', () => {
    const bench = answerBench()
    bench.started(1170)
    bench.stopped(1170, { reason: 'question.owner', detail: 'which way?' }, 1070, sha('a'))
    const admit = (cardId: number, card: string, key: string): void => {
      appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'worker:intake:window', cardId, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${key}`, payload: { card, lane: null, decision: 'auto', contour: 'cheap', depends: [] }, legacy: false })
    }
    admit(1171, '#1171 moved-away [implement/netwatch/S/cheap/auto] · depends — · blocks #1170', '1171')
    admit(1171, '#1171 moved-away [implement/netwatch/S/cheap/auto] · depends — · blocks —', '1171:readmitted')
    admit(1172, '#1172 the-answer [implement/netwatch/S/cheap/auto] · depends — · blocks #1170', '1172')
    bench.gitHub.open({ number: 1072 })
    bench.tick()
    bench.gitHub.close(1072, true)
    bench.tick()
    bench.tick()
    expect(ownerInbox(bench.db)).toEqual([])
    bench.close()
  })

  it('an answer that leaves no new head while changes stand on the current head goes again with the reason in its denial and stops nothing on the board', async () => {
    const bench = answerBench()
    bench.tools.heads = [sha('a'), sha('a')]
    bench.started(1171)
    bench.gitHub.open({ number: 1071, review: 'failure' })
    bench.tick()
    const key = answer(1171, 1071, sha('a'))
    const detail = `the answer session ${CARD_SESSION} left ${key} at ${sha('a')}`

    expect(await bench.answer(bench.leaseAnswer()!)).toMatchObject({ kind: 'denied', denial: { reason: 'left_nothing', detail: expect.stringContaining(detail) } })
    expect(eventsOf(bench.db, CARD_STOPPED)).toEqual([])
    bench.tick()

    const row = readBoard({ bus: boardReadsOfTheBus(bench.db), now: bench.clock.now(), watched: [], leaseOrders: {}, projections: REPORTED_PROJECTIONS, pulls: pullRequests(bench.db) }).execution.find(each => each.card === 1171)
    expect(row).toMatchObject({ pr: 1071, stage: 'fixes', markers: [] })
    bench.close()
  })

  it('a task.requeued is refused for a completed task of any queue but answer', () => {
    const bench = answerBench()
    bench.started(1170)
    bench.gitHub.open({ number: 1070, review: 'failure' })
    bench.gitHub.open({ number: 1071 })
    bench.tick()
    const ts = bench.clock.now().toISOString()
    queueTask(bench.db, ts, { queue: 'review', cardId: 1171, pr: 1071, head: sha('a') })
    const completed = (queue: Queue): Lease => {
      const lease = leaseNext(bench.db, pullRequests(bench.db), ts, queue, `worker:${queue}:worker-1`)!
      completeTask(bench.db, cardTransitions(), ts, lease, [])
      return lease
    }
    const requeue = (lease: Lease): void => {
      appendedAndReduced(bench.db, { ts, type: TASK_REQUEUED, actor: 'policy', cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: `${TASK_REQUEUED}:${lease.taskKey}`, payload: { task_key: lease.taskKey, queue: lease.queue }, legacy: false })
    }
    const review = completed('review')
    const answered = completed('answer')

    requeue(review)
    expect(eventsOf(bench.db, REJECTED).map(event => event.reason)).toEqual([`task ${review.taskKey} is completed, not stopped or withdrawn or superseded`])
    expect(taskState(bench.db, review.taskKey).state).toBe('completed')
    requeue(answered)
    expect(taskState(bench.db, answered.taskKey)).toMatchObject({ state: 'queued', failures: 0 })
    bench.close()
  })

  it('an answer with a stale lease_gen is refused and writes nothing', async () => {
    const bench = answerBench()
    bench.started(1096)
    bench.gitHub.open({ number: 996, review: 'failure' })
    bench.tick()
    const old = bench.leaseAnswer('worker:answer:old')!
    bench.clock.advance(LEASE_MS + 1)
    expect(expireLeases(bench.db, cardTransitions(), bench.clock.now().toISOString(), SILENT_MS)).toEqual([answer(1096, 996, sha('a'))])
    const current = bench.leaseAnswer('worker:answer:new')!
    expect([old.leaseGen, current.leaseGen]).toEqual([1, 2])

    const before = eventCount(bench.db)
    expect(await bench.answer(old)).toEqual({ kind: 'fenced', taskKey: answer(1096, 996, sha('a')) })
    expect(eventCount(bench.db)).toBe(before)
    expect(bench.tools.runs).toEqual([])

    bench.tools.during = () => {
      bench.clock.advance(LEASE_MS + 1)
      expireLeases(bench.db, cardTransitions(), bench.clock.now().toISOString(), SILENT_MS)
      bench.leaseAnswer('worker:answer:third')
    }
    const during = eventCount(bench.db)
    expect(await bench.answer(current)).toEqual({ kind: 'fenced', taskKey: answer(1096, 996, sha('a')) })
    expect(eventsOf(bench.db, CARD_ANSWERED)).toEqual([])
    const stepsWrittenWhileTheLeaseWasHeld = ['lease', 'tree']
    expect(eventsOf(bench.db, ANSWER_STEP).map(event => event.step)).toEqual(stepsWrittenWhileTheLeaseWasHeld)
    expect(eventCount(bench.db) - during).toBe(2 + stepsWrittenWhileTheLeaseWasHeld.length)
    bench.close()
  })
})

describe('a decision on a card is an event, and the card body stays as admitted', () => {
  const CARD = 1260
  const PR = 1160
  const DECISION = 378
  const DECIDED = 'the card may touch architecture/owner-merges.md'
  const BODY = textSha('#1260 decided [implement/netwatch/S/cheap/owner] · depends — · blocks —')
  const answerTasks = (db: DatabaseSync): string[] => (db.prepare(`SELECT task_key FROM tasks WHERE queue = 'answer' ORDER BY task_key`).all() as { task_key: string }[]).map(row => row.task_key)
  const checkTasks = (db: DatabaseSync): string[] => (db.prepare(`SELECT task_key FROM tasks WHERE queue IN ('witness', 'review') ORDER BY task_key`).all() as { task_key: string }[]).map(row => row.task_key)
  const admissions = (db: DatabaseSync): number => Number((db.prepare(`SELECT count(*) AS n FROM events WHERE type = '${CARD_ADMITTED}' AND card_id = ?`).get(CARD) as { n: number }).n)
  const decided = `${answer(CARD, PR, sha('a'))}:card-body-${BODY}:decision-${DECISION}`

  function stoppedOnTheOwner() {
    const bench = answerBench()
    bench.started(CARD)
    appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'worker:intake:window', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${CARD}:body`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], bodySha: BODY }, legacy: false })
    bench.gitHub.open({ number: PR, review: 'success' })
    bench.stopped(CARD, { reason: QUESTION_OWNER, detail: 'may the card touch architecture/owner-merges.md?' }, PR, sha('a'))
    bench.tick()
    return bench
  }

  function decide(bench: ReturnType<typeof answerBench>): void {
    recordDecision(bench.db, { ts: bench.clock.now().toISOString(), decisionId: DECISION, text: DECIDED, cards: [CARD] })
  }

  it('a decision with --card on a card stopped on question.owner queues exactly one continuation task', () => {
    const bench = stoppedOnTheOwner()
    expect(answerTasks(bench.db)).toEqual([])

    decide(bench)
    bench.tick()

    expect(answerTasks(bench.db)).toEqual([decided])
    expect(taskState(bench.db, decided)).toEqual({ state: 'queued', lease_gen: 0, failures: 0 })
    expect(admissions(bench.db)).toBe(2)
    expect(reduce(bench.db, 'pending', busProjections())).toMatchObject({ rejected: 0 })
    bench.close()
  })

  it('the same card decision delivered twice queues one continuation task keyed by the decision id', () => {
    const bench = stoppedOnTheOwner()
    decide(bench)
    bench.tick()
    expect(() => decide(bench)).toThrow(`${DECISION_RECORDED}:${DECISION} is already in the bus`)
    bench.tick()
    bench.tick()

    expect(queueTask(bench.db, bench.clock.now().toISOString(), { queue: 'answer', cardId: CARD, pr: PR, head: sha('a'), cardBody: BODY, decision: DECISION })).toBe(false)
    expect(answerTasks(bench.db)).toEqual([decided])
    expect(eventsOf(bench.db, TASK_ENQUEUED).filter(event => event.task_key === decided)).toHaveLength(1)
    expect(() => keyOf({ queue: 'review', cardId: CARD, pr: PR, head: sha('a'), decision: DECISION })).toThrow('only an answer task carries a decision id')
    bench.close()
  })

  it('launch and answer prompts carry the decisions of the card from one source', async () => {
    const bench = stoppedOnTheOwner()
    bench.tools.heads = [sha('a'), PUSHED]
    decide(bench)
    bench.tick()
    const block = cardDecisionBlock(cardDecisionLines(bench.db, CARD, bench.clock.now())).join('\n')
    expect(block).toBe(`${CARD_DECISIONS_HEADING}\nD-${DECISION}: ${DECIDED}`)

    const lease = bench.leaseAnswer()!
    expect(lease).toMatchObject({ taskKey: decided })
    expect(answerSourceOf(ANSWER_BUS.answers(bench.db), lease, bench.clock.now())).toMatchObject({ kind: 'decision', decisionId: DECISION, text: DECIDED })
    expect(await bench.answer(lease)).toMatchObject({ kind: 'answered', head: PUSHED })
    const answerPromptText = bench.tools.runs[0]!.argv.at(-1)!
    expect(answerPromptText).toContain(block)
    expect(answerPromptText).toContain(`The owner decided on this card: D-${DECISION}: ${DECIDED}`)

    const launchTask = { body: `#${CARD} decided`, card: { id: CARD } } as unknown as ShiftTask
    expect(withCardDecisions(launchTask, cardDecisionLines(bench.db, CARD, bench.clock.now())).body).toBe(`#${CARD} decided\n\n${block}`)
    expect(withCardDecisions(launchTask, [])).toBe(launchTask)
    bench.close()
  })

  it('a question.owner stop an answer task wrote on the pull request before its push is not continued by a card decision', () => {
    const bench = answerBench()
    bench.started(CARD)
    bench.gitHub.open({ number: PR, review: 'success' })
    bench.tick()
    const ts = bench.clock.now().toISOString()
    expect(queueTask(bench.db, ts, { queue: 'answer', cardId: CARD, pr: PR, head: sha('a') })).toBe(true)
    const lease = bench.leaseAnswer()!
    completeTask(bench.db, cardTransitions(), ts, lease, [{ ts, type: CARD_STOPPED, actor: 'worker:answer:worker-1', cardId: CARD, pr: PR, head: sha('a'), dedupeKey: `${CARD_STOPPED}:${lease.taskKey}:${lease.leaseGen}`, payload: { reason: QUESTION_OWNER, detail: 'may the answer touch architecture/owner-merges.md?' }, legacy: false }])
    bench.gitHub.open({ number: PR, head: PUSHED, review: 'success' })
    bench.tick()

    decide(bench)
    bench.tick()
    bench.tick()

    expect(answerTasks(bench.db).filter(key => key.includes(':decision-'))).toEqual([])
    bench.close()
  })

  it('a card decision queues no witness and no review and leaves the card body unchanged', () => {
    const bench = stoppedOnTheOwner()
    const checks = checkTasks(bench.db)
    expect(cardBodyShaOfCard(bench.db, CARD)).toBe(BODY)

    decide(bench)
    bench.tick()
    bench.tick()

    expect(answerTasks(bench.db)).toEqual([decided])
    expect(checkTasks(bench.db)).toEqual(checks)
    expect(cardBodyShaOfCard(bench.db, CARD)).toBe(BODY)
    expect(admissions(bench.db)).toBe(2)
    bench.close()
  })
})

describe('the answer executor', () => {
  it('no_card_tree only when the card has neither a start line nor an open pull request', async () => {
    const bench = answerBench()
    bench.tools.heads = [sha('a'), PUSHED, sha('a'), PUSHED]
    bench.startLine({ task: '931', worktree: bench.treeOf(931), branch: 'feat/card-931' })
    bench.stopped(931, { reason: 'question.agent', detail: 'a card with a start line' })
    bench.gitHub.open({ number: 932, review: 'failure' })
    bench.tick()
    expect(await bench.answer(bench.leaseAnswer()!)).toMatchObject({ kind: 'answered', taskKey: bench.question(931) })
    expect(await bench.answer(bench.leaseAnswer()!)).toMatchObject({ kind: 'answered', taskKey: answer(1032, 932, sha('a')) })

    bench.stopped(930, { reason: 'question.agent', detail: 'a card nobody started' })
    bench.tick()
    expect(await bench.answer(bench.leaseAnswer()!)).toMatchObject({ kind: 'denied', taskKey: bench.question(930), denial: { reason: 'no_card_tree' }, next: 'queued' })
    expect(eventsOf(bench.db, POLICY_DENIED)).toMatchObject([{ command: 'answer', kind: 'technical', reason: 'no_card_tree' }])
    expect(ownerInbox(bench.db)).toEqual([])
    bench.close()
  })

  it('a card whose tree is gone and has no open pull request is withdrawn with its own denial, spawns nothing and is not counted toward the third failure', async () => {
    const bench = answerBench()
    bench.started(1099)
    rmSync(bench.treeOf(1099), { recursive: true })
    bench.stopped(1099, { reason: 'question.agent', detail: 'a question from a tree that is gone' })
    bench.tick()

    expect(await bench.answer(bench.leaseAnswer()!)).toMatchObject({ kind: 'denied', denial: { reason: 'card_tree_gone', detail: expect.stringContaining(bench.treeOf(1099)) }, next: 'withdrawn' })
    expect(bench.tools.runs).toEqual([])
    expect(bench.tools.recreated).toEqual([])
    expect(eventsOf(bench.db, POLICY_DENIED)).toMatchObject([{ command: 'answer', kind: 'technical', reason: 'card_tree_gone' }])
    expect(taskState(bench.db, bench.question(1099)).state).toBe('withdrawn')
    expect(eventsOf(bench.db, CARD_STOPPED)).toEqual([{ reason: 'question.agent', detail: 'a question from a tree that is gone' }])
    bench.tick()
    expect(bench.leaseAnswer()).toBeNull()
    bench.close()
  })

  it('a failed recreation of the card tree is a technical answer_failed denial and the task is queued again', async () => {
    const bench = answerBench()
    bench.tools.recreating = () => {
      throw new Error('git worktree add failed')
    }
    bench.gitHub.open({ number: 996, review: 'failure' })
    bench.tick()

    expect(await bench.answer(bench.leaseAnswer()!)).toMatchObject({ kind: 'denied', taskKey: answer(1096, 996, sha('a')), denial: { kind: 'technical', reason: 'answer_failed', detail: expect.stringContaining('git worktree add failed') }, next: 'queued' })
    expect(bench.tools.runs).toEqual([])
    expect(eventsOf(bench.db, POLICY_DENIED)).toMatchObject([{ command: 'answer', kind: 'technical', reason: 'answer_failed' }])
    expect(taskState(bench.db, answer(1096, 996, sha('a'))).state).toBe('queued')
    bench.close()
  })

  it('a session that pushes no new head is set again instead of stopping the card', async () => {
    const bench = answerBench()
    bench.tools.heads = [sha('a'), sha('a')]
    bench.started(1098)
    bench.gitHub.open({ number: 998, review: 'failure' })
    bench.tick()

    expect(await bench.answer(bench.leaseAnswer()!)).toMatchObject({ kind: 'denied', denial: { reason: 'left_nothing' } })
    expect(eventsOf(bench.db, CARD_ANSWERED)).toEqual([])
    bench.close()
  })

  it('a session that asks for the owner stops the card with question.owner and its reason, and the owner inbox shows it', async () => {
    const bench = answerBench()
    const reason = 'the finding asks for a change to architecture/owner-merges.md'
    bench.tools.heads = [sha('a'), sha('a')]
    bench.started(1097)
    bench.gitHub.open({ number: 997, review: 'failure' })
    bench.tick()
    const lease = bench.leaseAnswer()!
    const ownerQuestion = ownerQuestionPath(bench.answers, CARD_SESSION, lease.leaseGen)
    bench.tools.during = () => writeFileSync(ownerQuestion, writtenQuestion(reason, ON_THE_OWNERS_FILE))

    expect(await bench.answer(lease)).toMatchObject({ kind: 'stopped', reason: 'question.owner', detail: reason })
    expect(bench.tools.runs[0]!.argv.at(-1)).toContain(ownerQuestion)
    expect(eventsOf(bench.db, CARD_STOPPED)).toEqual([{ reason: 'question.owner', detail: reason, questions: [expect.objectContaining({ text: reason, card: 1097, ...ON_THE_OWNERS_FILE })] }])
    expect(eventsOf(bench.db, CARD_ANSWERED)).toEqual([])
    expect(bench.tools.published).toEqual([])
    const inbox = ownerInbox(bench.db)
    expect(inbox.map(line => line.card_id)).toEqual([1097])
    expect(inboxText(inbox[0]!)).toContain(reason)
    bench.close()
  })

  it('a session question of a window kind stops the card as question.agent, and only a path of risk R1, an owner kind or a card a decision reserves goes to question.owner, delegated or not', async () => {
    const bench = answerBench()
    const WORDS = 'the finding needs it, reserved by the owner: may the answer go on?'
    const questions: Record<number, Partial<Question>> = {
      1120: { paths: ['scripts/core/lease.ts', 'package.json'] },
      1121: { paths: ['src/materialize/plan.ts'] },
      1122: { kind: 'owner-path', paths: ['contract/factory-permissions.json'] },
      1123: { kind: 'owner-kept-decision' },
      1124: { kind: 'owner-kept-decision' },
      1125: { kind: 'owner-path', paths: ['contract/factory-permissions.json'] },
      1126: { kind: 'claude-config', paths: ['.claude/settings.json'] },
      1127: { paths: ['eslint.config.mjs'] },
      1128: { paths: ['scripts/core/lease.ts'] },
    }
    const delegated = [1124, 1125, 1127, 1128]
    const cards = Object.keys(questions).map(Number)
    bench.tools.heads = cards.flatMap(() => [sha('a'), sha('a')])
    for (const cardId of cards) {
      bench.started(cardId)
      bench.gitHub.open({ number: cardId - 100, review: 'failure' })
    }
    for (const cardId of delegated)
      appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: SHARD_ISSUED, actor: 'owner', cardId, pr: null, head: null, dedupeKey: `${SHARD_ISSUED}:${cardId}`, payload: { id: `shard-${cardId}`, under: null }, legacy: false })
    appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: DECISION_RECORDED, actor: 'owner', cardId: null, pr: null, head: null, dedupeKey: `${DECISION_RECORDED}:90`, payload: { source: 'owner', decision_id: 90, text: '#1128 reserved: the owner answers it', scope: [1128] }, legacy: false })
    bench.tick()

    const reasons: Record<number, string> = {}
    for (const _ of cards) {
      const lease = bench.leaseAnswer()!
      bench.tools.during = () => writeFileSync(ownerQuestionPath(bench.answers, CARD_SESSION, lease.leaseGen), writtenQuestion(WORDS, questions[lease.cardId]))
      const outcome = await bench.answer(lease)
      expect(outcome).toMatchObject({ kind: 'stopped', detail: WORDS })
      reasons[lease.cardId] = (outcome as { reason: string }).reason
    }

    expect(reasons).toEqual({
      1120: 'question.agent',
      1121: 'question.owner',
      1122: 'question.owner',
      1123: 'question.owner',
      1124: 'question.owner',
      1125: 'question.owner',
      1126: 'question.owner',
      1127: 'question.owner',
      1128: 'question.owner',
    })
    expect(ownerInbox(bench.db).map(line => line.card_id)).toEqual([1121, 1122, 1123, 1124, 1125, 1126, 1127, 1128])
    expect(bench.tools.published).toEqual([])
    bench.tick()
    const asked = (bench.db.prepare(`SELECT card_id FROM tasks WHERE queue = 'answer' AND state = 'queued' ORDER BY card_id`).all() as { card_id: number }[]).map(row => row.card_id)
    expect(asked).toEqual([1120])
    bench.close()
  }, NINE_ANSWER_ROUNDS_MS)

  it('a pull request that turns dirty after its last round gets an answer task to resolve the conflict on its current head once the update node refused to merge main', async () => {
    const bench = answerBench()
    bench.started(1130)
    bench.gitHub.open({ number: 1030, review: 'failure' })
    bench.tick()
    expect(await bench.answer(bench.leaseAnswer()!)).toMatchObject({ kind: 'answered', taskKey: answer(1130, 1030, sha('a')), head: PUSHED })

    bench.gitHub.open({ number: 1030, head: PUSHED, review: 'success', mergeable_state: 'dirty' })
    updateRefusedTheMerge(bench, 1130, 1030, PUSHED)
    bench.started(1131)
    bench.gitHub.open({ number: 1031, head: sha('b'), mergeable_state: 'dirty', draft: true })
    bench.tick()
    bench.tick()

    const queued = (bench.db.prepare(`SELECT task_key FROM tasks WHERE queue = 'answer' AND state = 'queued'`).all() as { task_key: string }[]).map(row => row.task_key)
    expect(queued).toEqual([answer(1130, 1030, PUSHED)])
    bench.tools.heads = [PUSHED, sha('f')]
    const lease = bench.leaseAnswer()!
    expect(answerSourceOf(ANSWER_BUS.answers(bench.db), lease, bench.clock.now())).toBeNull()
    expect(await bench.answer(lease)).toMatchObject({ kind: 'answered', taskKey: answer(1130, 1030, PUSHED), head: sha('f') })
    expect(bench.tools.runs[1]!.argv.at(-1)).toContain(`pull request #1030 conflicts with main at ${PUSHED}`)
    expect(eventsOf(bench.db, POLICY_DENIED)).toEqual([{ command: 'update_branch', kind: 'technical', reason: MERGE_REFUSED, detail: 'the card tree could not take main' }])
    bench.close()
  })

  it('a dirty pull request whose card tree stands mid-merge gets an answer that finishes the merge without reset or abort', async () => {
    const bench = answerBench()
    bench.started(1132)
    bench.gitHub.open({ number: 1032, head: PUSHED, review: 'success', mergeable_state: 'dirty' })
    updateRefusedTheMerge(bench, 1132, 1032, PUSHED)
    bench.tick()
    bench.tools.merge = { kind: 'mid-merge', files: ['scripts/core/queue.ts', 'package.json'] }
    bench.tools.heads = [PUSHED, sha('f')]

    expect(await bench.answer(bench.leaseAnswer()!)).toMatchObject({ kind: 'answered', taskKey: answer(1132, 1032, PUSHED), head: sha('f') })
    const prompt = bench.tools.runs[0]!.argv.at(-1)!
    expect(prompt).toContain(`its tree ${bench.treeOf(1132)} stands mid-merge with scripts/core/queue.ts, package.json unmerged: finish that merge where it stands`)
    expect(prompt).toContain('never git merge --abort, git reset or a new merge over it')
    expect(prompt).not.toContain(`merge origin/main into the branch`)
    expect(bench.tools.published).toEqual([{ branch: 'feat/card-1132', commitMessage: expect.stringContaining('on PR #1032') }])
    expect(eventsOf(bench.db, CARD_ANSWERED)).toMatchObject([{ source: 'changes', from: PUSHED, to: sha('f') }])
    bench.close()
  })

  it('a dirty pull request whose card tree cannot be read opens a named owner wait and spawns no session', async () => {
    const bench = answerBench()
    bench.started(1133)
    bench.gitHub.open({ number: 1033, head: PUSHED, mergeable_state: 'dirty' })
    updateRefusedTheMerge(bench, 1133, 1033, PUSHED)
    bench.tick()
    bench.tools.merge = { kind: 'unreadable', why: 'not a git repository' }

    const outcome = await bench.answer(bench.leaseAnswer()!)
    expect(outcome).toMatchObject({ kind: 'waiting', taskKey: answer(1133, 1033, PUSHED), detail: expect.stringContaining('not a git repository') })
    expect(bench.tools.runs).toEqual([])
    expect(eventsOf(bench.db, OWNER_WAIT_OPENED)).toMatchObject([{ id: (outcome as { wait: string }).wait, need: 'decision', card: 1133, pr: 1033, text: expect.stringContaining(bench.treeOf(1133)) }])
    expect(taskState(bench.db, answer(1133, 1033, PUSHED)).state).toBe('completed')
    bench.tick()
    expect(bench.leaseAnswer()).toBeNull()
    bench.close()
  })

  it('the tree reader sees a merge stopped on a conflict, a clean tree, and a directory that is no git tree', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'bus-answer-merge-'))
    const worktree = path.join(root, 'tree')
    const git = (...args: string[]): string => execFileSync('git', ['-C', worktree, '-c', 'user.name=bus', '-c', 'user.email=bus@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    const card = { session: CARD_SESSION, worktree, branch: 'feat/card-1134' }
    mkdirSync(worktree)
    git('init', '-q', '-b', 'main')
    writeFileSync(path.join(worktree, 'a.txt'), 'base\n')
    git('add', '-A')
    git('commit', '-q', '-m', 'base')
    git('checkout', '-q', '-b', card.branch)
    writeFileSync(path.join(worktree, 'a.txt'), 'card\n')
    git('commit', '-q', '-am', 'card')
    git('checkout', '-q', 'main')
    writeFileSync(path.join(worktree, 'a.txt'), 'main\n')
    git('commit', '-q', '-am', 'main')
    git('checkout', '-q', card.branch)
    expect(treeMergeOf(card)).toEqual({ kind: 'none' })

    expect(() => git('merge', '-q', 'main')).toThrow()
    expect(treeMergeOf(card)).toEqual({ kind: 'mid-merge', files: ['a.txt'] })
    writeFileSync(path.join(worktree, 'a.txt'), 'both\n')
    git('add', 'a.txt')
    expect(treeMergeOf(card)).toEqual({ kind: 'mid-merge', files: [] })

    expect(treeMergeOf({ ...card, worktree: path.join(root, 'gone') })).toMatchObject({ kind: 'unreadable' })
    rmSync(root, { recursive: true, force: true })
  })
})

describe('the card tree of every start path', () => {
  it('changes on a card started by launch still start a fix round from card.started', async () => {
    const bench = answerBench()
    bench.started(1110)
    bench.startLine({ task: '1110', session: 'an-older-session', worktree: path.join(bench.home, 'mc-1110'), branch: 'feat/card-1110' })
    bench.gitHub.open({ number: 1010, review: 'failure' })
    bench.tick()

    expect(await bench.answer(bench.leaseAnswer()!)).toMatchObject({ kind: 'answered', session: CARD_SESSION, resumed: true, head: PUSHED })
    expect(bench.tools.runs[0]!.cwd).toBe(bench.treeOf(1110))
    expect(bench.tools.recreated).toEqual([])
    bench.close()
  })

  it('changes on a card started by a shift chain start a fix round in the tree of the chain', async () => {
    const bench = answerBench()
    const tree = path.join(bench.home, 'mc-1111')
    bench.startLine({ task: '1111', shift: '/shift/2026-10-11-f', worktree: tree, branch: 'feat/card-1111' })
    bench.gitHub.open({ number: 1011, review: 'failure' })
    bench.tick()

    expect(await bench.answer(bench.leaseAnswer()!)).toMatchObject({ kind: 'answered', taskKey: answer(1111, 1011, sha('a')), session: 'new-session-1', resumed: false, head: PUSHED })
    expect(bench.tools.runs[0]!.cwd).toBe(tree)
    expect(bench.tools.runs[0]!.argv.slice(-3, -1)).toEqual(['--session-id', 'new-session-1'])
    expect(bench.tools.published).toEqual([{ branch: 'feat/card-1111', commitMessage: expect.stringContaining('answer for #1111 on PR #1011') }])
    expect(bench.tools.recreated).toEqual([])
    expect(eventsOf(bench.db, POLICY_DENIED)).toEqual([])
    expect(ownerInbox(bench.db)).toEqual([])
    bench.close()
  })

  it('changes on a card started by task:start start a fix round in its worktree', async () => {
    const bench = answerBench()
    const tree = path.join(bench.home, 'mc-1112')
    bench.startLine({ task: '1112', card: { id: '1112' }, session: 'window-session-1', worktree: tree, branch: 'feat/card-1112' })
    bench.startLine({ task: '1112', verification: 'run', ended: '2026-10-11T10:00:00.000Z' })
    bench.gitHub.open({ number: 1012, review: 'failure' })
    bench.tick()

    expect(await bench.answer(bench.leaseAnswer()!)).toMatchObject({ kind: 'answered', session: 'new-session-1', resumed: false, head: PUSHED })
    expect(bench.tools.runs[0]!.cwd).toBe(tree)
    expect(bench.tools.runs[0]!.argv).not.toContain('--resume')
    expect(bench.tools.runs[0]!.argv.slice(-3, -1)).toEqual(['--session-id', 'new-session-1'])
    expect(bench.tools.published.map(each => each.branch)).toEqual(['feat/card-1112'])
    expect(eventsOf(bench.db, POLICY_DENIED)).toEqual([])
    bench.close()
  })

  it('changes on a card that ran without launch or a chain start a fix round with no no_card_tree', async () => {
    const bench = answerBench()
    bench.gitHub.open({ number: 1013, review: 'failure' })
    bench.tick()

    expect(await bench.answer(bench.leaseAnswer()!)).toMatchObject({ kind: 'answered', session: 'new-session-1', resumed: false, head: PUSHED })
    const tree = path.join(bench.home, 'mc-1113')
    expect(bench.tools.recreated).toEqual([{ worktree: tree, branch: 'feat/card-1113' }])
    expect(bench.tools.runs[0]!.cwd).toBe(tree)
    expect(bench.tools.published.map(each => each.branch)).toEqual(['feat/card-1113'])
    expect(eventsOf(bench.db, POLICY_DENIED)).toEqual([])
    bench.close()
  })

  it('an answer task stopped on no_card_tree is queued again once the card tree can be brought up', async () => {
    const bench = answerBench()
    bench.gitHub.open({ number: 1014, review: 'failure' })
    bench.gitHub.open({ number: 1015, review: 'failure' })
    bench.tick()
    const stopOn = (reason: string): void => {
      for (let failure = 0; failure < FAILURES_TO_STOP; failure++)
        failTask(bench.db, cardTransitions(), bench.clock.now().toISOString(), bench.leaseAnswer()!, { reason, withdraw: false }, SILENT_MS)
    }
    stopOn('no_card_tree')
    stopOn('answer_failed')
    expect(taskState(bench.db, answer(1114, 1014, sha('a'))).state).toBe('stopped')
    expect(taskState(bench.db, answer(1115, 1015, sha('a'))).state).toBe('stopped')

    bench.tick()

    expect(taskState(bench.db, answer(1114, 1014, sha('a')))).toMatchObject({ state: 'queued', failures: 0 })
    expect(taskState(bench.db, answer(1115, 1015, sha('a'))).state).toBe('stopped')
    expect(await bench.answer(bench.leaseAnswer()!)).toMatchObject({ kind: 'answered', taskKey: answer(1114, 1014, sha('a')), head: PUSHED })
    const tree = path.join(bench.home, 'mc-1114')
    expect(bench.tools.recreated).toEqual([{ worktree: tree, branch: 'feat/card-1114' }])
    expect(bench.tools.runs.map(run => run.cwd)).toEqual([tree])
    bench.tick()
    expect(bench.leaseAnswer()).toBeNull()
    bench.close()
  })
})

describe('the answer worker', () => {
  it('ships switched off: without --on it opens nothing and exits 0', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const opened = vi.fn(openBus)
    const build = (db: DatabaseSync): AnswerNodeOnFakeStore => new AnswerNodeOnFakeStore(ANSWER_WIRING, { liveSession: () => null, silentMs: SILENT_MS, db, answerer: async () => ({ session: 's', resumed: true, before: null, after: null, owner: null }), ownerMerges: () => OWNER_MERGES, clock: () => new Date(), cardText: () => null, session: 'worker-1', mode: 'shadow', env: {}, isolation: () => ({ level: 'none', why: 'switched off' }) })
    expect(ANSWER_ROOT).toMatch(/export async function runAnswerWorker\(argv: string\[\], run: AnswerRun\): Promise<number> \{\n {2}return ANSWER_BUS\.runNode\(argv, 'answer', run\.busPath, /)
    expect(await runSwitchedNodeOnFakeStore(opened, STAMP, { argv: [], kind: 'answer', busPath: '/nonexistent/bus.db', build }, { pause: async () => {} })).toBe(0)
    expect(opened).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalledWith(expect.stringContaining('switched off'))
  })
})

describe('the key of a task that carries a card body', () => {
  const BODY = '0123abcd4567ef89'

  it('keyOf refuses a card body on a queue that is not answer', () => {
    expect(() => keyOf({ queue: 'review', cardId: 1114, pr: 1014, head: sha('a'), cardBody: BODY })).toThrow('only an answer task carries a card body sha')
    expect(keyOf({ queue: 'answer', cardId: 1114, pr: 1014, head: sha('a'), cardBody: BODY })).toBe(`${answer(1114, 1014, sha('a'))}:card-body-${BODY}`)
  })

  it('keyOf refuses a malformed card body on an answer task', () => {
    for (const cardBody of ['', 'xyz', 'ABCDEF0123456789', '0123abc'])
      expect(() => keyOf({ queue: 'answer', cardId: 1114, pr: 1014, head: sha('a'), cardBody })).toThrow('only an answer task carries a card body sha')
  })

  it('answerCardBodyOf carries only a well-formed card body sha from a candidate row', () => {
    expect(answerCardBodyOf({ card_body: BODY })).toBe(BODY)
    for (const card_body of [undefined, null, 1146, '', 'xyz', 'ABCDEF0123456789', '0123abc', `${BODY}${BODY}${BODY}${BODY}${BODY}`])
      expect(answerCardBodyOf({ card_body })).toBeUndefined()
  })
})
