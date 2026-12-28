import type { CardStart, CardStarter, QueuedCard, StartedCard } from '../../nodes/launch/launch-executor.js'
import type { SessionContinuer } from '../../nodes/launch/launch-starter.js'
import type { SessionStart } from '../../nodes/launch/session-continuation.js'
import type { Lease } from '../bus/bus-fake.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { CARD_ADMITTED, CARD_SESSION_ENDED, CARD_STARTED, CARD_STOPPED, CARD_WAITING, OWNER_WAIT_OPENED, PR_OPENED, QUESTION_AGENT } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { MachineSessions } from '../../core/quality/machine-sessions.js'
import { ownerQuestionPath } from '../../nodes/answer/answer-prompts.js'
import { claudeAnswerer } from '../../nodes/answer/answerer.js'
import { GIT_DENIED } from '../../nodes/launch/ended-session.js'
import { LaunchDuty } from '../../nodes/launch/launch-worker.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { AnswerExecutorOnTheFake as AnswerExecutor } from '../bus/answer-detection.js'
import { busOnFakeStore, LaunchNodeOnFakeStore, nodeSupplyOnFakeStore } from '../bus/bus-fake.js'
import { gateLines } from '../bus/gate-stream.js'
import { sha } from '../bus/github-fake.js'
import { cardTransitionsOnTheFake, eventsOf, LAUNCH_BUS, mergeBench } from '../bus/merge-bench.js'
import { claudeClient } from '../client/claude-client.js'
import { questionBlock, writtenQuestion } from './question-report.js'

const LAUNCH_ON_THE_FAKE = { rejection: Rejection, bus: LAUNCH_BUS, duty: LaunchDuty }
const NODE_SUPPLY = nodeSupplyOnFakeStore(cardTransitionsOnTheFake())
const { appendEvent, leaseNext, queueTask } = busOnFakeStore(DatabaseSync, Rejection)

const CARD = 3063
const PR = 9063
const GATE = 'pnpm run gate'
const TEXT = `card: #${CARD} a-card [implement/construct/M/cheap/auto] · depends — · blocks —\nbranch: feat/card-${CARD}\ntouches: scripts/a.ts, scripts/a.test.ts\ncontinue: auto\nwho: shift\n\nDo it.\n`

const outsideLine = (file: string, line: string): string => `outside the change: ${file} > holds — ${line}; CI judges`
const GREEN_TREE = 'c'.repeat(40)
const TIMEOUT_RED = outsideLine('scripts/tests/ci/check-matrix.test.ts', 'Error: Test timed out in 5000ms.')
const SANDBOX_RED = outsideLine('scripts/tests/review/reviewer.test.ts', 'fatal: could not create leading directories: Operation not permitted')
const RED_IN_THE_TOUCHES = outsideLine('scripts/a.test.ts', 'Error: Test timed out in 5000ms.')
const RED_OF_THE_CARD = 'failed: scripts/tests/ci/select.test.ts > holds — AssertionError: expected 1 to be 2'
const REFUSED_BY_GIT = 'fatal: Unable to create \'/repo/.git/index.lock\': Operation not permitted'
const BARE_QUESTION = 'check-matrix: timeout; may the bus push?'

interface Red { gate: string, question: string, stopReason?: string, greenTree?: string | null, refusedCommit?: boolean }

const NOT_THE_CARDS: Readonly<Record<string, Red>> = {
  'a timeout the question names by its bare test': { gate: TIMEOUT_RED, question: BARE_QUESTION },
  'a sandbox refusal': { gate: SANDBOX_RED, question: 'scripts/tests/review/reviewer.test.ts is red in the sandbox, outside the touches' },
  'a sandbox refusal the question quotes': { gate: SANDBOX_RED, question: 'reviewer.test.ts is red on fatal: could not create leading directories: Operation not permitted; may the bus push?' },
  'both beside each other': { gate: `${TIMEOUT_RED}\n${SANDBOX_RED}`, question: 'check-matrix and reviewer are red; the witnesses are green' },
}

const STILL_ASKED: Readonly<Record<string, Red>> = {
  'the gate named no red as outside the change': { gate: 'green', question: BARE_QUESTION },
  'a red of the card stands beside one outside': { gate: `${TIMEOUT_RED}\n${RED_OF_THE_CARD}`, question: BARE_QUESTION },
  'the red is in the touches of the card': { gate: RED_IN_THE_TOUCHES, question: 'scripts/a.test.ts: timeout; may the bus push?' },
  'the question names another red': { gate: TIMEOUT_RED, question: 'check-matrix timed out and scripts/tests/ci/select.test.ts fails; may the bus push?' },
  'the question carries another matter': { gate: TIMEOUT_RED, question: 'check-matrix timed out. Does the owner want the flag renamed?' },
  'the question starts as a pull request line': { gate: TIMEOUT_RED, question: 'PR #2540 changes the same function; which of the two should hold?' },
  'the question starts as a no-PR line': { gate: TIMEOUT_RED, question: 'no PR yet: does the owner want the flag renamed?' },
  'the question starts as an action line': { gate: TIMEOUT_RED, question: 'action: may I delete the released decisions?' },
  'a line after the question asks as an action line': { gate: TIMEOUT_RED, question: `${BARE_QUESTION}\naction: may I delete the released decisions?` },
  'a line after the question states another matter as a pull request line': { gate: TIMEOUT_RED, question: `${BARE_QUESTION}\nPR #2540 changes the same function and the owner has to choose which of the two holds.` },
  'a line after the question states another matter as an action line': { gate: TIMEOUT_RED, question: `${BARE_QUESTION}\naction: delete the released decisions before the push` },
  'a line after the question states another matter as a contract line': { gate: TIMEOUT_RED, question: `${BARE_QUESTION}\ncontract: the /v1 field is removed, the owner has to accept the break` },
  'a line after the question states another matter as a no-PR line': { gate: TIMEOUT_RED, question: `${BARE_QUESTION}\nno PR until the owner names the flag.` },
  'another matter shares the sentence of the red': { gate: TIMEOUT_RED, question: 'check-matrix timed out, and does the owner want the flag renamed?' },
  'another matter uses a word of the gate': { gate: TIMEOUT_RED, question: 'check-matrix timed out. Should the package be published without a changeset?' },
  'a witness is red beside it': { gate: TIMEOUT_RED, question: 'check-matrix timed out and W2 fails on its assertion; may the bus push?' },
  'the witnesses are red in the words of the gate': { gate: TIMEOUT_RED, question: 'check-matrix timed out and the witnesses are red; may the bus push?' },
  'the test is named by a verb of the question': { gate: outsideLine('scripts/tests/cli/add.test.ts', 'Error: Test timed out in 5000ms.'), question: 'May I add a new runtime dependency?' },
  'the test is named by a verb beside words of the gate': { gate: outsideLine('scripts/tests/cli/add.test.ts', 'Error: Test timed out in 5000ms.'), question: 'add a timeout test?' },
  'the test is named by a verb of an option': { gate: outsideLine('scripts/tests/ci/select.test.ts', 'Error: Test timed out in 5000ms.'), question: 'Which option should the owner select for the flag name?' },
}

const benches: MergeBench[] = []
const roots: string[] = []

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  benches.splice(0).forEach(made => made.close())
  roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true }))
})

function scratch(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'not-the-cards-'))
  roots.push(root)
  return root
}

function record(made: MergeBench, type: string, payload: Record<string, unknown>, pr: number | null = null): void {
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type, actor: 'worker:launch:launch-1', cardId: CARD, pr, head: null, dedupeKey: `${type}:${CARD}`, payload, legacy: false })
}

function admittedBench(): MergeBench {
  const made = mergeBench()
  benches.push(made)
  record(made, CARD_ADMITTED, { card: `#${CARD}`, lane: 'lane-1', decision: 'auto', contour: 'cheap', depends: [], admission: 'admission-1', text: TEXT, textSha: textSha(TEXT) })
  made.tick()
  return made
}

interface Ended { made: MergeBench, published: number, continued: number }

async function launchEndingOn({ gate, question, stopReason, greenTree = GREEN_TREE, refusedCommit = false }: Red): Promise<Ended> {
  const made = admittedBench()
  let published = 0
  let continued = 0
  const starter: CardStarter & SessionContinuer = {
    start: (card: QueuedCard): CardStart => ({ kind: 'started', card: { session: 's-1', worktree: `/trees/mc-${card.cardId}`, branch: `feat/card-${card.cardId}`, base: 'f'.repeat(40), pid: 4242, pgid: 4242 } }),
    stop: () => {},
    continueFrom: (_card: QueuedCard, from: StartedCard): CardStart => {
      continued += 1
      return { kind: 'started', card: { ...from, session: 's-2' } }
    },
  }
  const publish = (_card: StartedCard, _start: SessionStart): void => {
    published += 1
    if (!refusedCommit)
      record(made, PR_OPENED, { pr: PR }, PR)
  }
  const node = new LaunchNodeOnFakeStore(LAUNCH_ON_THE_FAKE, { silentMs: SILENT_MS, db: made.db, starter, continuer: starter, clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes: { commandLine: () => null, signalGroup: () => {} }, resulted: () => true, handedOff: () => false, reportOf: () => `#${CARD} a-card\nresult: stopped on a red\n${gate}\n${stopReason === undefined ? '' : `stop reason: ${stopReason}\n`}${question === '' ? '' : `${questionBlock(question)}\n`}`, committed: () => refusedCommit, publish, greenGate: () => greenTree, machine: new MachineSessions(scratch(), () => false, 16), lanes: () => 4, disk: () => ({ bavail: 1, bsize: 1024 ** 4 }), isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }) })
  const controller = new AbortController()
  await node.run({ pause: async () => controller.abort(), signal: controller.signal, supply: NODE_SUPPLY })
  made.tick()
  node.stopOverdue()
  made.tick()
  return { made, published, continued }
}

async function answerEndingOn({ gate, question }: Red): Promise<Ended> {
  const made = admittedBench()
  const home = scratch()
  const answers = path.join(home, 'answers')
  const worktree = path.join(home, `mc-${CARD}`)
  mkdirSync(worktree)
  writeFileSync(path.join(worktree, 'construct.json'), JSON.stringify({ harness: { command: 'pnpm run quality' }, shift: { prepush: [GATE] } }))
  record(made, CARD_STARTED, { session: 'card-session-1', worktree, branch: `feat/card-${CARD}`, base: sha('1') })
  record(made, CARD_STOPPED, { reason: QUESTION_AGENT, detail: question })
  made.tick()
  const { id: stop } = made.db.prepare('SELECT max(id) AS id FROM events WHERE type = ?').get(CARD_STOPPED) as { id: number }
  queueTask(made.db, made.clock.now().toISOString(), { queue: 'answer', cardId: CARD, stop })
  let published = 0
  const answerer = claudeAnswerer(answers, {
    client: claudeClient,
    cardText: () => TEXT,
    available: () => true,
    remoteHead: () => sha('a'),
    spawn: async (run) => {
      gateLines([GATE], false, gate).forEach(line => run.onLine?.(line))
      writeFileSync(ownerQuestionPath(answers, 'card-session-1', 1), writtenQuestion(question))
      writeFileSync(run.stdoutPath, `${JSON.stringify({ type: 'result', subtype: 'success', result: 'answered' })}\n`)
      return 0
    },
    newSession: () => 'answer-1',
    now: Date.now,
    publish: () => {},
    pending: () => [],
    underLoad: LAUNCH_BUS,
  })
  const publish = (): void => {
    published += 1
    record(made, PR_OPENED, { pr: PR }, PR)
  }
  const executor = new AnswerExecutor({ cards: cardTransitionsOnTheFake(), silentMs: SILENT_MS, db: made.db, answerer, ownerMerges: () => '', clock: made.clock.now, trees: { home, exists: () => true, branchOf: pr => `feat/card-${pr}`, recreate: () => {}, bringTo: () => {} }, dirty: () => false, liveSession: () => null, prepare: () => {}, publishing: { committed: () => true, publish } })
  await executor.answer(leaseNext(made.db, pullRequests(made.db), made.clock.now().toISOString(), 'answer', 'worker:answer:worker-1') as Lease)
  made.tick()
  return { made, published, continued: 0 }
}

describe('a red the gate named as not the card\'s (law 2 of 0.52, D-359, D-441 (2))', () => {
  it('launch and answer publish the tree when the gate named every red as sandbox or load outside the change, and open no wait', async () => {
    for (const [why, red] of Object.entries(NOT_THE_CARDS)) {
      const launched = await launchEndingOn(red)
      expect({ why, published: launched.published, continued: launched.continued, waits: eventsOf(launched.made.db, OWNER_WAIT_OPENED), stops: eventsOf(launched.made.db, CARD_STOPPED) }).toEqual({ why, published: 1, continued: 0, waits: [], stops: [] })
      for (const line of red.gate.split('\n'))
        expect(eventsOf(launched.made.db, CARD_SESSION_ENDED)).toEqual([expect.objectContaining({ published: true, detail: expect.stringContaining(line) })])

      const answered = await answerEndingOn(red)
      expect({ why, published: answered.published, waits: eventsOf(answered.made.db, OWNER_WAIT_OPENED), stops: eventsOf(answered.made.db, CARD_STOPPED).length }).toEqual({ why, published: 1, waits: [], stops: 1 })
      for (const line of red.gate.split('\n'))
        expect(vi.mocked(console.log).mock.calls.flat()).toContainEqual(expect.stringContaining(line))
    }
  })

  it('a question about any other red still opens its wait and pushes nothing', async () => {
    for (const [why, red] of Object.entries(STILL_ASKED)) {
      for (const endingOn of [launchEndingOn, answerEndingOn]) {
        const { made, published, continued } = await endingOn(red)
        expect({ why, node: endingOn.name, published, continued, waits: eventsOf(made.db, OWNER_WAIT_OPENED).length }).toEqual({ why, node: endingOn.name, published: 0, continued: 0, waits: 1 })
      }
    }
  })

  it('a session that asks nothing is published on a red the gate named as outside the change', async () => {
    const { made, published } = await launchEndingOn({ gate: SANDBOX_RED, question: '' })

    expect(published).toBe(1)
    expect(eventsOf(made.db, CARD_STOPPED)).toEqual([])
  })

  it('a session that asks nothing and names another stop reason stops with no pull request', async () => {
    const { made, published, continued } = await launchEndingOn({ gate: SANDBOX_RED, question: '', stopReason: 'the migration of the second table is not written' })

    expect({ published, continued }).toEqual({ published: 0, continued: 0 })
    expect(eventsOf(made.db, CARD_STOPPED)).toEqual([expect.objectContaining({ reason: 'fault' })])
    expect((await launchEndingOn({ gate: SANDBOX_RED, question: '', stopReason: 'reviewer.test.ts is red in the sandbox' })).published).toBe(1)
  })

  it('a session that asks nothing and whose commit tree-pr did not publish stops on that refusal, not as machine overloaded', async () => {
    const { made, published, continued } = await launchEndingOn({ gate: SANDBOX_RED, question: '', refusedCommit: true })

    expect({ published, continued, waiting: eventsOf(made.db, CARD_WAITING) }).toEqual({ published: 1, continued: 0, waiting: [] })
    expect(eventsOf(made.db, CARD_STOPPED)).toEqual([expect.objectContaining({ reason: 'fault', detail: expect.stringContaining('it opened no pull request') })])
  })

  it('the lines of a report publish nothing while no green gate is recorded on the tree as the session left it', async () => {
    const silent = await launchEndingOn({ gate: `${SANDBOX_RED}\nselect.test.ts fails on its assertion too`, question: '', greenTree: null })
    const asking = await launchEndingOn({ gate: TIMEOUT_RED, question: BARE_QUESTION, greenTree: null })

    expect([silent, asking].map(({ published, continued }) => ({ published, continued }))).toEqual([{ published: 0, continued: 0 }, { published: 0, continued: 0 }])
    expect(eventsOf(silent.made.db, CARD_STOPPED)).toEqual([expect.objectContaining({ reason: 'fault' })])
    expect(eventsOf(asking.made.db, OWNER_WAIT_OPENED)).toHaveLength(1)
  })

  it('a refusal of git itself beside a red outside the change still stops the card on the refusal', async () => {
    for (const question of ['', 'does the owner want the flag renamed?']) {
      const { made, published } = await launchEndingOn({ gate: `${SANDBOX_RED}\n${REFUSED_BY_GIT}`, question })

      expect(published).toBe(0)
      expect(eventsOf(made.db, CARD_STOPPED)).toEqual([expect.objectContaining({ code: GIT_DENIED, blocker: REFUSED_BY_GIT })])
    }
  })
})
