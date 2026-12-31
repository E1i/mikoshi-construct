/* eslint-disable test/prefer-lowercase-title -- card #3670 asks each title to be the id of its mutation */
import type { Question } from '../../core/ports/question.js'
import type { AnswerRounds } from '../../core/repositories/answer-repository.js'
import type { CardSession, Lease } from '../../nodes/answer/answer-source.js'
import type { AnswerTwins } from '../../nodes/answer/carried-tree.js'
import type { CardConcept } from '../../nodes/answer/concept-scope.js'
import type { CardPaths } from '../../nodes/answer/duties/index.js'
import type { ProgramEnd, Programs } from '../../ports/child-process.js'
import type { UnselectedWitness } from '../../ports/witnesses.js'
import { Buffer } from 'node:buffer'
import { getEventListeners, once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { QUESTION_OWNER } from '../../core/events/events.js'
import { QUEUED } from '../../core/events/stored-event.js'
import { GENERATED_FILES } from '../../core/layout/generated-files.js'
import { CardTreeCarrier } from '../../nodes/answer/carried-tree.js'
import { answerScope } from '../../nodes/answer/concept-scope.js'
import { spawnClient } from '../../nodes/answer/duties/client.js'
import { AnswerOutcomes } from '../../nodes/answer/duties/index.js'
import { WitnessUnselected } from '../../nodes/answer/duties/tree.js'
import { refusedTwinAnswer } from '../../policy/touch-scope.js'
import { sha } from '../bus/github-fake.js'

vi.mock('../../policy/touch-scope.js', { spy: true })

const NOW = new Date('2027-01-01T10:00:00.000Z')
const CARD = 41
const HEAD = sha('a')
const PUSHED = sha('b')
const LEASE: Lease = { taskKey: `answer:${CARD}:7`, queue: 'answer', cardId: CARD, pr: null, head: HEAD, leaseGen: 1, actor: 'worker:answer:w' }
const SESSION: CardSession = { session: 'card-session', worktree: '/trees/a', branch: 'feat/a' }
const TWIN = GENERATED_FILES.surface.path
const TOUCHED = 'scripts/core/card/touched.ts'
const LINKED = 'scripts/core/card/linked.ts'
const FOREIGN = 'scripts/core/card/foreign.ts'
const PROBE = 'scripts/core/card/probe.ts'
const DECISION = 'D-441'
const UNSELECTED: UnselectedWitness = { id: 'W1', test: 'the law', file: 'tests/law.test.ts', declared: [] }
const UNFINISHED_LINE = 'an unfinished line'
const ENDED: ProgramEnd = { exitCode: 0, signal: null, startError: null, runError: null }
const QUESTION: Question = {
  contract: 1,
  id: 'asked-by-the-session',
  kind: 'agent-question',
  card: CARD,
  text: 'the words of the session',
  paths: [],
  options: [{ label: 'keep', effect: 'the card goes on' }, { label: 'cut', effect: 'the card stops' }],
  recommended: 1,
  why: 'the session cannot choose',
}

function outcomesOver(paths: Partial<CardPaths> = {}) {
  const cards = { admittedBodyOf: () => ({ admission_event_id: 9, touches: [], creates: [] }) } as unknown as ReturnType<AnswerRounds['cards']>
  const rounds = {
    cards: () => cards,
    events: () => [],
    bodyOf: () => null,
    cutByRestart: () => false,
    completeTask: vi.fn<AnswerRounds['completeTask']>((_ts, _lease, _events, inTheSameCommit) => inTheSameCommit?.()),
    failTask: vi.fn<AnswerRounds['failTask']>(() => QUEUED),
    openOwnerWait: vi.fn<AnswerRounds['openOwnerWait']>(() => 'Q1'),
  } satisfies Partial<AnswerRounds>
  const answers = rounds as Partial<AnswerRounds> as AnswerRounds
  const outcomes = new AnswerOutcomes({ answers, clock: () => NOW, ownerMerges: () => '', silentMs: 1000 }, { ownerBoundary: () => undefined, reserved: () => [], ...paths })
  return { rounds, answers, outcomes }
}

function carrierOver({ commit = () => null, paths = {} }: { commit?: AnswerTwins['commit'], paths?: Partial<CardPaths> } = {}) {
  const { rounds, answers, outcomes } = outcomesOver(paths)
  const carrier = new CardTreeCarrier({
    answers,
    silentMs: 1000,
    trees: { home: '/trees', exists: () => true, branchOf: () => SESSION.branch, recreate: () => {}, bringTo: () => {} },
    liveSession: () => null,
    changedInTheTree: () => [],
    twins: { tree: () => ({ drop: () => {}, reading: () => null, write: () => {} }), commit },
  }, outcomes)
  return { rounds, carrier }
}

function regenerated(commit: AnswerTwins['commit']) {
  vi.mocked(refusedTwinAnswer).mockReturnValue({ kind: 'regenerated', files: [TWIN], rest: [] })
  return carrierOver({ commit }).carrier.twinOnlyStop(LEASE, [TWIN], 'refused', null, SESSION)
}

function regeneratedWhenTheCommitThrows(error: Error) {
  return regenerated(() => {
    throw error
  })
}

function deniedOverTheUncommittedTwin(error: WitnessUnselected) {
  return {
    kind: 'denied',
    taskKey: LEASE.taskKey,
    denial: { kind: 'technical', reason: 'answer_failed', detail: `card #${CARD}: the bus regenerated ${TWIN} in ${SESSION.worktree} and committed nothing: ${error.message}; the answer goes again over that tree` },
    next: QUEUED,
  }
}

function stopPayload(rounds: ReturnType<typeof outcomesOver>['rounds']): unknown {
  return rounds.completeTask.mock.calls[0]![2]!.at(-1)!.payload
}

function probesNamed(...probes: string[]) {
  return (files: readonly string[]): string[] => files.filter(file => probes.includes(file))
}

function startedClient() {
  const root = mkdtempSync(path.join(tmpdir(), 'node-answer-3670-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const output = new PassThrough()
  let end: (how: ProgramEnd) => void = () => {}
  const ended = new Promise<ProgramEnd>((resolve) => {
    end = resolve
  })
  const programs: Partial<Programs> = { start: () => ({ pid: null, input: null, output, errors: null, exited: ended, ended }) }
  const controller = new AbortController()
  const lines: string[] = []
  const exitCode = spawnClient({
    cwd: root,
    command: 'client',
    argv: [],
    stdoutPath: path.join(root, 'out'),
    stderrPath: path.join(root, 'err'),
    env: {},
    signal: controller.signal,
    onLine: line => lines.push(line),
  }, programs as Programs)
  const abortListeners = (): number => getEventListeners(controller.signal, 'abort').length
  return { output, end, controller, lines, exitCode, abortListeners }
}

async function clientWithAnUnfinishedLine() {
  const client = startedClient()
  const read = once(client.output, 'data')
  client.output.write(UNFINISHED_LINE)
  await read
  return client
}

beforeEach(() => {
  vi.mocked(refusedTwinAnswer).mockReset().mockReturnValue({ kind: 'owner' })
})

it('M28a66e84ff2093b23d72b32b6505d6c9c0b4092434393b9ff877d3610abaa606', () => {
  const error = new WitnessUnselected([UNSELECTED])
  expect(regeneratedWhenTheCommitThrows(error)).toEqual(deniedOverTheUncommittedTwin(error))
})

it('M67f14f2466daca21ada8c8a00d002c701df2d6f3b17b7fc4e7e9d826db5c36ba', () => {
  expect(() => regeneratedWhenTheCommitThrows(new Error('the disk is full'))).toThrow('the disk is full')
})

it('Mc1c5529262b786f96faaededf5e6d934821b4b8f1e1a582576d27723b3827939', () => {
  const error = new WitnessUnselected([UNSELECTED])
  expect(regeneratedWhenTheCommitThrows(error)).toEqual(deniedOverTheUncommittedTwin(error))
  expect(() => regeneratedWhenTheCommitThrows(new Error('the disk is full'))).toThrow('the disk is full')
})

it('M7931d7060c3be949aee54b2129ea5860f8f83d071161c9b6f3a55898801ceb07', () => {
  expect(regenerated(() => PUSHED)).toEqual({ kind: 'answered', taskKey: LEASE.taskKey, session: SESSION.session, resumed: false, head: PUSHED })
})

it('M8e725152df8c536ee59ed3c1f0d507b0143195865d501d7812a918616be7b7ea', () => {
  const { rounds, carrier } = carrierOver({ paths: { ownerBoundary: () => 'R1' } })
  expect(carrier.refusedOrDenied(LEASE, { kind: 'technical', reason: 'outside_touches', detail: `outside the touches: ${FOREIGN}` }, null)).toMatchObject({ kind: 'stopped', reason: QUESTION_OWNER })
  expect(stopPayload(rounds)).not.toHaveProperty('widen')
})

it('Mcc95d5e3693cbbbd1d48a7e9635640b275eaff2e2e7dfc7a44677e0ea81f087d', () => {
  const concept: CardConcept = { touches: [TOUCHED], creates: [], ownerPath: () => false }
  const importers = new Map([[TOUCHED, [LINKED]], [FOREIGN, [LINKED]]])
  expect(answerScope([LINKED, FOREIGN], concept, () => importers, probesNamed(LINKED, FOREIGN))).toEqual({
    widened: [
      { path: LINKED, reason: `imports the touched ${TOUCHED}` },
      { path: FOREIGN, reason: `imported by the untouched ${LINKED}` },
    ],
    probes: [],
    outside: [],
  })
})

it('Mf89778fa15896eede65dcaaaaed864e4f058aa2512eeae6054880a4699cb0ef4', () => {
  expect(answerScope([PROBE, FOREIGN], null, () => new Map(), probesNamed(PROBE)).probes).toEqual([PROBE])
})

it('Mbe141eeeba7cf9f0154e4fe3679444bb3a02ac2abbad7db5e069e769a3764051', () => {
  expect(answerScope([PROBE, FOREIGN], null, () => new Map(), probesNamed(PROBE)).outside).toEqual([FOREIGN])
})

it('Mc3ec60b87d0fbb75636d57327c3f4f226d6ee04198f9e678a813906abe7612c9', async () => {
  const aborted = await clientWithAnUnfinishedLine()
  aborted.controller.abort()
  await expect(aborted.exitCode).rejects.toThrow('The operation was aborted')
  expect(aborted.lines).toEqual([UNFINISHED_LINE])
  const finished = await clientWithAnUnfinishedLine()
  finished.end(ENDED)
  await expect(finished.exitCode).resolves.toBe(0)
  expect(finished.lines).toEqual([UNFINISHED_LINE])
})

it('Mca75df18c959b9d9b2509920bf2fc81044403d3081ea544afda9f1db3b724b2a', async () => {
  const { controller, exitCode, abortListeners } = startedClient()
  expect(abortListeners()).toBe(1)
  controller.abort()
  await expect(exitCode).rejects.toThrow('The operation was aborted')
  expect(abortListeners()).toBe(0)
})

it('Md41ba1c18dac3754e4095e0725f2fd5660b91e83327dea82adade99843fb94b1', async () => {
  const { output, end, lines, exitCode } = startedClient()
  const bytes = Buffer.from('é\n')
  const read = once(output, 'end')
  output.write(bytes.subarray(0, 1))
  output.end(bytes.subarray(1))
  await read
  end(ENDED)
  await expect(exitCode).resolves.toBe(0)
  expect(lines).toEqual(['é'])
})

it('M540d0b07e0c9308311a3239cacfea3393d995c2399fc404c541ae66b70454ac9', async () => {
  const { end, exitCode, abortListeners } = startedClient()
  expect(abortListeners()).toBe(1)
  end(ENDED)
  await expect(exitCode).resolves.toBe(0)
  expect(abortListeners()).toBe(0)
})

it('M038be14628bb5f390ac67678b5c13177f4c069dcf6829c22bfd62457e0a9947b', () => {
  const { rounds, outcomes } = outcomesOver()
  outcomes.ownersStop(LEASE, 'may it widen', [], undefined, [FOREIGN])
  expect(stopPayload(rounds)).toEqual({ reason: QUESTION_OWNER, detail: 'may it widen', widen: [FOREIGN] })
})

it('M355fca99fd769969c4bc628aa9d7daf5f76301b46ba1b2dd718fb98a2b0a8dbf', () => {
  const { rounds, outcomes } = outcomesOver({ windowDecision: () => DECISION })
  outcomes.ownersStop(LEASE, 'may it widen', [], undefined, [FOREIGN])
  expect(rounds.openOwnerWait).toHaveBeenCalledExactlyOnceWith(NOW.toISOString(), LEASE.actor, expect.objectContaining({ decision: DECISION }))
})

it('M573b0b5338fa7875172e476be6e312effc43d89c48910193e00e28e531654259', () => {
  const { rounds, outcomes } = outcomesOver()
  outcomes.ownersStop(LEASE, 'it asks', [], 'the words for the owner', [], QUESTION)
  expect(rounds.openOwnerWait).toHaveBeenCalledExactlyOnceWith(NOW.toISOString(), LEASE.actor, expect.objectContaining({ question: { ...QUESTION, text: 'the words for the owner' } }))
})
