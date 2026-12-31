/* eslint-disable test/prefer-lowercase-title -- card #3669 asks each title to be the id of its mutation */
import type { BusCarriedTree, BusEventRow } from '../../core/ports/bus-contract.js'
import type { AnswerRounds } from '../../core/repositories/answer-repository.js'
import type { CardSession, Lease } from '../../nodes/answer/answer-source.js'
import type { AnswerTwins, CarriedTreeParts } from '../../nodes/answer/carried-tree.js'
import type { AnswerDenial, CardPaths, Widened } from '../../nodes/answer/duties/index.js'
import type { UnselectedWitness } from '../../ports/witnesses.js'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { CARD_STARTED, CARD_STOPPED, QUESTION_AGENT, QUESTION_OWNER, TASK_FAILED, TOUCHES_FOLLOWED } from '../../core/events/events.js'
import { QUEUED } from '../../core/events/stored-event.js'
import { GENERATED_FILES } from '../../core/layout/generated-files.js'
import { PREFIX } from '../../nodes/answer/answerer-contract.js'
import { CardTreeCarrier } from '../../nodes/answer/carried-tree.js'
import { AnswerOutcomes } from '../../nodes/answer/duties/index.js'
import { refusedTwinAnswer } from '../../policy/touch-scope.js'
import { unselectedWitnessesLine } from '../../ports/witnesses.js'
import { sha } from '../bus/github-fake.js'

vi.mock('../../policy/touch-scope.js', { spy: true })

const NOW = new Date('2026-12-25T10:00:00.000Z')
const CARD = 41
const HEAD = sha('a')
const TREE_HEAD = sha('b')
const LEASE: Lease = { taskKey: `answer:${CARD}:7`, queue: 'answer', cardId: CARD, pr: null, head: HEAD, leaseGen: 1, actor: 'worker:answer:w' }
const SESSION: CardSession = { session: 'card-session', worktree: '/trees/a', branch: 'feat/a' }
const TWIN = GENERATED_FILES.surface.path
const FOREIGN = 'scripts/core/card/card-bodies.ts'
const LEFT: BusCarriedTree = { path: SESSION.worktree, head: TREE_HEAD, localCommits: [TREE_HEAD], dirty: true }
const FAILED: AnswerDenial = { kind: 'technical', reason: 'answer_failed', detail: 'the client fell' }
const HELD: AnswerDenial = { kind: 'technical', reason: 'held_for_owner', detail: 'the owner holds the card' }
const UNSELECTED: UnselectedWitness = { id: 'W1', test: 'the law', file: 'tests/law.test.ts', declared: [] }
const WIDENED: Widened = {
  event: { ts: NOW.toISOString(), type: TOUCHES_FOLLOWED, actor: LEASE.actor, cardId: CARD, pr: null, head: HEAD, dedupeKey: 'widened', payload: {}, legacy: false },
  reason: 'the touches were widened',
}

function outside(file: string): AnswerDenial {
  return { kind: 'technical', reason: 'outside_touches', detail: `outside the touches: ${file}` }
}

function carrierOver(parts: Partial<CarriedTreeParts> = {}) {
  const started = { id: 1, data: SESSION } as unknown as BusEventRow
  const returned = { id: 4, type: TASK_FAILED, data: { queue: LEASE.queue, tree: LEFT } } as unknown as BusEventRow
  const cards = { admittedBodyOf: () => ({ admission_event_id: 9, touches: [], creates: [] }) } as unknown as ReturnType<AnswerRounds['cards']>
  const rounds = {
    treeCarrierQueue: LEASE.queue,
    cards: () => cards,
    events: ({ types }) => types?.includes(TASK_FAILED) === true ? [returned] : [],
    latest: ({ types }) => types?.includes(CARD_STARTED) === true ? started : null,
    sessionsOf: () => [],
    pullRequestsOf: vi.fn<AnswerRounds['pullRequestsOf']>(() => []),
    bodyOf: () => null,
    cutByRestart: () => false,
    completeTask: vi.fn<AnswerRounds['completeTask']>(),
    failTask: vi.fn<AnswerRounds['failTask']>(() => QUEUED),
  } satisfies Partial<AnswerRounds>
  const answers = rounds as Partial<AnswerRounds> as AnswerRounds
  const paths: CardPaths = { ownerBoundary: () => undefined, reserved: () => [] }
  const outcomes = new AnswerOutcomes({ answers, clock: () => NOW, ownerMerges: () => '', silentMs: 1000 }, paths)
  const carrier = new CardTreeCarrier({
    answers,
    silentMs: 1000,
    trees: { home: '/trees', exists: () => true, branchOf: () => SESSION.branch, recreate: () => {}, bringTo: () => {} },
    liveSession: () => null,
    changedInTheTree: () => [],
    treeState: () => null,
    ...parts,
  }, outcomes)
  return { rounds, carrier }
}

function printed(stream: 'log' | 'error') {
  const spy = vi.spyOn(console, stream).mockImplementation(() => {})
  onTestFinished(() => spy.mockRestore())
  return spy
}

function detailOfTheReturned(tree: BusCarriedTree): string | undefined {
  const outcome = carrierOver({ treeState: () => tree }).carrier.refusedOrDenied(LEASE, FAILED, null, SESSION)
  return outcome.kind === 'denied' ? outcome.denial.detail : undefined
}

function windowStopEvents(widened: Widened | null) {
  vi.mocked(refusedTwinAnswer).mockReturnValue({ kind: 'window', twins: [TWIN], sources: [], detail: 'it differs' })
  const { rounds, carrier } = carrierOver()
  expect(carrier.twinOnlyStop(LEASE, [TWIN], 'refused', widened, SESSION)).toMatchObject({ kind: 'stopped', reason: QUESTION_AGENT })
  return rounds.completeTask.mock.calls[0]![2]
}

beforeEach(() => {
  vi.mocked(refusedTwinAnswer).mockReset().mockReturnValue({ kind: 'owner' })
})

it('M8aaa533a9193a03c39b4baa069697c3fa7855b8233832cedf7a70ba9aa25525b', () => {
  printed('error')
  printed('log')
  const liveSession = vi.fn<CarriedTreeParts['liveSession']>(() => null)
  const { rounds, carrier } = carrierOver({ liveSession, ownTree: () => ({ kind: 'kept', head: TREE_HEAD }) })
  rounds.pullRequestsOf.mockImplementation(() => {
    throw new Error('the disk is full')
  })
  expect(carrier.owned(LEASE)).toBeNull()
  expect(rounds.pullRequestsOf).toHaveBeenCalled()
  expect(liveSession).not.toHaveBeenCalled()
})

it('M621efd95d117560c2e40d6195e5bd3bf5c3cebfc82e7bbd0ed0ebaaf843c1142', () => {
  const error = printed('error')
  const { carrier } = carrierOver({ ownTree: () => {
    throw new Error('no such tree')
  } })
  expect(carrier.owned(LEASE)).toBeNull()
  expect(error).toHaveBeenCalledExactlyOnceWith(`${PREFIX}card #${CARD}: the returned tree is not owned: no such tree`)
})

it('M64f67daceb3fd04fd27a8afd634883f0476c15cc90acfc8ac2a8162efcb7a37a', () => {
  const log = printed('log')
  carrierOver({ ownTree: () => ({ kind: 'kept', head: TREE_HEAD }) }).carrier.owned(LEASE)
  expect(log).toHaveBeenCalledExactlyOnceWith(`${PREFIX}card #${CARD}: the answer owns the returned tree ${SESSION.worktree}: kept at ${TREE_HEAD}`)
})

it('M6ce72c65f6857de93b72344a04c6eb639c66697f0335c2c9efb48741598646da', () => {
  const log = printed('log')
  carrierOver({ ownTree: () => ({ kind: 'unselected', head: TREE_HEAD, unselected: [UNSELECTED] }) }).carrier.owned(LEASE)
  expect(log).toHaveBeenCalledExactlyOnceWith(`${PREFIX}card #${CARD}: the answer owns the returned tree ${SESSION.worktree}: unselected at ${TREE_HEAD}; the bus pushed nothing and the answer session takes the tree: ${unselectedWitnessesLine([UNSELECTED])}`)
})

it('M2bf83530387fe4dafd4dbadec20354345b5bb38a4c1278b14e4df05a75dc91ef', () => {
  const { carrier } = carrierOver({ treeState: () => LEFT })
  expect(carrier.refusedOrDenied(LEASE, FAILED, null)).toEqual({ kind: 'denied', taskKey: LEASE.taskKey, denial: FAILED, next: QUEUED })
})

it('M9472c10d4d0d0d5a726c6537b3423e8b42ffc7ac75d71b40b4acd911c53341fc', () => {
  expect(carrierOver().carrier.refusedOrDenied(LEASE, HELD, null)).toEqual({ kind: 'denied', taskKey: LEASE.taskKey, denial: HELD, next: QUEUED })
})

it('Ma4c5472822ad8d8dd72db22a76bbb962c6a1581279919473c7d074652d98dd14', () => {
  const tree = vi.fn<AnswerTwins['tree']>(() => ({ drop: () => {}, reading: () => null, write: () => {} }))
  const { carrier } = carrierOver({ twins: { tree, commit: () => null } })
  expect(carrier.refusedOrDenied(LEASE, outside(TWIN), null)).toMatchObject({ kind: 'stopped', reason: QUESTION_OWNER })
  expect(tree).not.toHaveBeenCalled()
})

it('M7fa670cd9dbdfb2ad42e5c44546e62542919e329c015a3dd20956fd116ddb434', () => {
  const { rounds, carrier } = carrierOver()
  carrier.refusedOrDenied(LEASE, outside(FOREIGN), WIDENED)
  expect(rounds.completeTask.mock.calls[0]![2]).toEqual([WIDENED.event, expect.objectContaining({ type: CARD_STOPPED })])
})

it('M4fe950c737050e1a70e0d95b849650c4f68752543633c8135fde4839fd7f7b77', () => {
  const { rounds, carrier } = carrierOver()
  expect(carrier.twinOnlyStop(LEASE, [TWIN], 'refused', WIDENED, SESSION)).toMatchObject({ kind: 'stopped', reason: QUESTION_OWNER })
  expect(rounds.completeTask.mock.calls[0]![2]).toEqual([WIDENED.event, expect.objectContaining({ type: CARD_STOPPED })])
})

it('M7a19a414bf8b306323998842e5aa2ebdb1107f9388cc9d2f23ddd71f208964e9', () => {
  const { carrier } = carrierOver({ treeState: () => LEFT })
  expect(carrier.refusedOrDenied(LEASE, HELD, null, SESSION)).toMatchObject({ kind: 'denied', denial: HELD })
})

it('Me9c82a309ee63196723e684fc0cf05b44298467fe63033e97f482fb48607ab1c', () => {
  const { carrier } = carrierOver({ treeState: () => LEFT })
  expect(carrier.refusedOrDenied({ ...LEASE, head: null }, FAILED, null, SESSION)).toMatchObject({ kind: 'denied', denial: FAILED })
})

it('Mcd5f9022b10e5efcc0c04b31d5363b3c84a942b6ffbeb5c5464093146539afb8', () => {
  expect(detailOfTheReturned({ ...LEFT, dirty: false })).toBe(`${FAILED.detail}; the tree ${LEFT.path} is returned at ${TREE_HEAD} with 1 unpushed commit, and the next answer on the card owns it`)
})

it('Md088b94f8cf8e26131d166f2adb1033f04d4032aeacecc64c3137fe73ebc9477', () => {
  expect(detailOfTheReturned({ ...LEFT, localCommits: [sha('c'), TREE_HEAD] })).toBe(`${FAILED.detail}; the tree ${LEFT.path} is returned at ${TREE_HEAD} with 2 unpushed commits and uncommitted changes, and the next answer on the card owns it`)
})

it('M546442ed8f32ca3290cb1a0e424e344db87e9b78d79699446609ee68cf7c5864', () => {
  expect(windowStopEvents(WIDENED)).toEqual([WIDENED.event, expect.objectContaining({ type: CARD_STOPPED })])
})

it('M98a4e3b5e6413eaab06cb813ad7d7858462ec031c5c1ded58986b66791a8c674', () => {
  const [stop] = windowStopEvents(null)
  expect(stop).toMatchObject({ type: CARD_STOPPED })
  expect(stop!.payload).not.toHaveProperty('widen')
})
