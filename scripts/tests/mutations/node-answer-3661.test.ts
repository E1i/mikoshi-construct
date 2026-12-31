/* eslint-disable test/prefer-lowercase-title -- card #3661 asks each title to be the id of its mutation */
import type { ShiftGate } from '../../../src/manifest.js'
import type { Question } from '../../core/ports/question.js'
import type { AnswerRounds, AnswerSlices } from '../../core/repositories/answer-repository.js'
import type { AnswerParts } from '../../nodes/answer/answer-executor.js'
import type { AnswerSource, CardSession, Lease } from '../../nodes/answer/answer-source.js'
import type { Answered, Answerer } from '../../nodes/answer/answerer-contract.js'
import type { SessionQuestion } from '../../policy/session-question.js'
import { beforeEach, expect, it, vi } from 'vitest'
import { PREPUSH_COMMAND } from '../../ci/prepush.js'
import { CARD_STARTED, QUESTION_AGENT } from '../../core/events/events.js'
import { QUEUED } from '../../core/events/stored-event.js'
import { AnswerExecutor } from '../../nodes/answer/answer-executor.js'
import { roundGateOf, violationPrompt } from '../../nodes/answer/answer-prompts.js'
import { answerCommitMessage } from '../../nodes/answer/answer-publication.js'
import { questionRule } from '../../nodes/answer/answer-questions.js'
import { CLIENT_REFUSED } from '../../ports/client/index.js'
import { sha } from '../bus/github-fake.js'

const NOW = new Date('2026-12-31T00:00:00.000Z')
const CARD = 41
const PR = 7
const HEAD = sha('a')
const PUSHED = sha('b')
const ROW = 'boundary:a->b'
const QUESTION_FILE = '/answers/s.1.owner.txt'
const SESSION: CardSession = { session: 'card-session', worktree: '/trees/no-such-tree', branch: 'feat/a' }
const LEASE: Lease = { taskKey: `answer:${CARD}:5`, queue: 'answer', cardId: CARD, pr: null, head: null, leaseGen: 1, actor: 'worker:answer:w' }
const LEASE_ON_THE_PR: Lease = { ...LEASE, pr: PR, head: HEAD }
const ANSWERED_ON_THE_SAME_HEAD: Answered = { session: 'answer-session', resumed: false, before: HEAD, after: HEAD, owner: null }
const ANSWERED_WITH_A_PUSH: Answered = { ...ANSWERED_ON_THE_SAME_HEAD, after: PUSHED }
const LACKS_A_WIDEN: SessionQuestion = { refused: { raw: '{}', reasons: ['no option widens'], owners: false, lacksWiden: true } }
const GROWTH: Question = { contract: 1, id: '1', kind: 'ratchet-growth', card: CARD, text: 'May the row grow?', paths: [], options: [{ label: 'grow', effect: 'it grows' }, { label: 'cut', effect: 'it stays' }], recommended: 2, why: 'A new import.', rows: [ROW] }

const NO_EVENTS: AnswerSlices = { where: () => NO_EVENTS, slice: () => [] }

type CardReadings = ReturnType<AnswerRounds['cards']>
type Holds = ReturnType<AnswerRounds['holds']>
type EventRow = NonNullable<ReturnType<AnswerRounds['latest']>>
type PullRow = ReturnType<AnswerRounds['pullRequestsOf']>[number]

function roundsOf(asked: boolean, over: Partial<AnswerRounds> = {}): AnswerRounds {
  const cards = {
    downgradeWaitOpenOn: () => false,
    standingStopOf: () => asked ? { id: 5, payload: { reason: QUESTION_AGENT, detail: 'which name to keep' } } : null,
    admittedBodyOf: () => null,
    closedWaitAnswersOfCard: () => [],
  } as unknown as CardReadings
  const holds = { events: () => [] } as unknown as Holds
  const started = { id: 1, type: CARD_STARTED, data: SESSION } as unknown as EventRow
  return {
    cards: () => cards,
    holds: () => holds,
    slices: () => NO_EVENTS,
    events: () => [],
    latest: ({ types }) => types?.includes(CARD_STARTED) === true ? started : null,
    sessionsOf: () => [SESSION.session],
    pullRequestsOf: () => [],
    pullRequestOf: () => null,
    unmergedDependenciesOf: () => [],
    failsOnlyWithMain: () => false,
    decisionOfKey: () => undefined,
    decisionsInForceAt: () => [],
    decisionLinesOf: () => [],
    bodyOf: () => null,
    latestWidenStopOf: () => null,
    assertHeld: () => {},
    onAnOldCardBody: () => false,
    answeredCauseOf: () => null,
    isStaleLease: () => false,
    cutByRestart: () => false,
    append: () => true,
    completeTask: () => {},
    delayTask: () => {},
    releaseTask: () => {},
    failTask: () => QUEUED,
    reviewRounds: 3,
    failuresToStop: 3,
    downgradeWaitOpen: 'downgrade_wait_open',
    ...over,
  } as Partial<AnswerRounds> as AnswerRounds
}

function executorOver(answers: AnswerRounds, parts: Partial<AnswerParts> = {}): AnswerExecutor {
  return new AnswerExecutor({
    answers,
    answerer: async () => ANSWERED_WITH_A_PUSH,
    trees: { home: '/trees', exists: () => true, branchOf: () => SESSION.branch, recreate: () => {}, bringTo: () => {} },
    ownerMerges: () => '',
    clock: () => NOW,
    silentMs: 1000,
    liveSession: () => null,
    ready: () => ({ said: null, broken: null }),
    dirty: () => false,
    localHead: () => HEAD,
    ...parts,
  })
}

async function treesWhoseLocalHeadIsRead(answered: Answered): Promise<CardSession[]> {
  const localHead = vi.fn<(card: CardSession) => string | null>(() => HEAD)
  await executorOver(roundsOf(true), { answerer: async () => answered, localHead }).answer(LEASE)
  return localHead.mock.calls.map(([card]) => card)
}

async function pushedRoundOverATree(dirty: boolean): Promise<{ kind: string, published: number }> {
  let published = 0
  const opened = { pr: PR, state: 'open', draft: 0 } as unknown as PullRow
  const publishing = {
    committed: () => true,
    publish: () => {
      published += 1
    },
  }
  const { kind } = await executorOver(roundsOf(true, { pullRequestsOf: () => published === 0 ? [] : [opened] }), { dirty: () => dirty, publishing }).answer(LEASE)
  return { kind, published }
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  return () => {
    vi.restoreAllMocks()
  }
})

it('M11f3d1cfda4e9fee1d06669af867634c15434afc612b53115e6de4bc5165ac3f', async () => {
  const outcome = await executorOver(roundsOf(false, { failsOnlyWithMain: () => true })).answer(LEASE_ON_THE_PR)
  expect(outcome).toMatchObject({ kind: 'waiting', reason: 'fails_only_with_main' })
})

it('M687bdac724e954cb5b73b6d9015a272f682a91615d29261e6c7a43135bd1aa37', async () => {
  const outcome = await executorOver(roundsOf(false)).answer(LEASE_ON_THE_PR)
  expect(outcome).toMatchObject({ kind: 'denied', denial: { reason: 'nothing_to_answer', detail: expect.stringContaining(` on ${HEAD}`) } })
})

it('M2aa2f1375e36b25daae3585d11253885889c8898172ff3f0d82af490e2b6ad0c', async () => {
  const answerer = vi.fn<Answerer>(async () => ANSWERED_WITH_A_PUSH)
  const outcome = await executorOver(roundsOf(true), { answerer, clientRefusal: () => 'the client is not signed in' }).answer(LEASE)
  expect(outcome).toMatchObject({ kind: 'denied', denial: { reason: CLIENT_REFUSED, detail: expect.stringContaining('the client is not signed in') } })
  expect(answerer).not.toHaveBeenCalled()
})

it('Mf3a69459c0eb0b2336e1a7a58c6f95ef4d4078f0d7c4122bdb190565c982601c', async () => {
  const answerer = vi.fn<Answerer>(async () => ({ ...ANSWERED_WITH_A_PUSH, owner: LACKS_A_WIDEN }))
  expect(await executorOver(roundsOf(true), { answerer }).answer(LEASE)).toMatchObject({ kind: 'answered', head: PUSHED })
  expect(answerer).toHaveBeenCalledTimes(1)
})

it('M1c63ab7f192fb2a0408d8c865a21239ab7e3f1c13b1bfb3a811c75ea46b17985', () => {
  const openOwnerWait = vi.fn<AnswerRounds['openOwnerWait']>(() => 'Q1')
  const executor = executorOver(roundsOf(false, { liftHeldAtOpen: () => null, openOwnerWait }))
  // eslint-disable-next-line dot-notation
  expect(executor['waiting'](LEASE, SESSION, 'no git')).toMatchObject({ kind: 'waiting', wait: 'Q1' })
  expect(openOwnerWait.mock.calls[0]![2]).not.toHaveProperty('pr')
})

it('M6da7979ace7a5f52b99452648c81729a34d59fd4e09fbb84d4428e5c3f6ec1c8', async () => {
  expect(await treesWhoseLocalHeadIsRead(ANSWERED_ON_THE_SAME_HEAD)).toEqual([SESSION])
})

it('M8273568074deb73f08b60658ea3fdd8b591f2e4618f85242212919e2dae4d09e', async () => {
  expect(await treesWhoseLocalHeadIsRead(ANSWERED_WITH_A_PUSH)).toEqual([])
})

it('M1ffb2272e8adb602b13ee8671406ff47e563f693cc129cfccb8c50a87faacf7b', async () => {
  expect(await pushedRoundOverATree(false)).toEqual({ kind: 'published', published: 1 })
})

it('Mdc651d4136b160b80ca7337fa5d2e9402d6aa6e22f1e3d683dbf79a0e57bab3f', async () => {
  expect(await pushedRoundOverATree(true)).toEqual({ kind: 'answered', published: 0 })
})

it('M270b9f183fa65d7bbf17e70d2bb955b96120abf734ddef15e0854d8b13707f39', () => {
  const review = { kind: 'changes', findings: ['the fix is missing'], refusedRows: [ROW], events: [], decisions: [] } as AnswerSource
  // eslint-disable-next-line dot-notation
  const outcome = executorOver(roundsOf(false))['ratchetGrowthRefused'](LEASE, review, { record: GROWTH }, [])
  expect(outcome).toMatchObject({ kind: 'stopped', reason: QUESTION_AGENT })
})

it('Md97a1aa1d5e5e74ae84494524b2fc115c745364f0e3227673f827066a06545cc', () => {
  expect(violationPrompt(LEASE, SESSION, QUESTION_FILE)).toContain(`the import that cannot be avoided: ${questionRule(QUESTION_FILE)}`)
})

it('M59ac53d187745163319894fe135d18a9136121fe99f3f008080c59881e250df0', () => {
  const gate: ShiftGate = { prepush: [PREPUSH_COMMAND], handoffWrite: null, codeMatrix: null }
  expect(roundGateOf(gate, null)).toEqual(gate)
})

it('M32b1058c0c4622532149d81fe74f72ec8ca0772ec4f5769763626d8aee15a9c6', () => {
  expect(answerCommitMessage(LEASE_ON_THE_PR).split('\n')[0]).toBe(`answer for #${CARD} on PR #${PR}`)
})

it('M8b65d9c1643db91e5b6a9a79edd4d9e66cda25481313d0ab099b328e22b9183f', () => {
  expect(answerCommitMessage(LEASE).split('\n')[0]).toBe(`answer for #${CARD}`)
})

it('Meb7ea2874f23a88de7de6b6c6a7c9ee73442cb90d78e7b93dda37e422e4796db', () => {
  const titles = [LEASE, LEASE_ON_THE_PR].map(lease => answerCommitMessage(lease).split('\n')[0])
  expect(titles).toEqual([`answer for #${CARD}`, `answer for #${CARD} on PR #${PR}`])
})
