/* eslint-disable test/prefer-lowercase-title -- card #3671 asks each title to be the id of its mutation */
import type { Question } from '../../core/ports/question.js'
import type { AnswerRounds } from '../../core/repositories/answer-repository.js'
import type { Lease } from '../../nodes/answer/answer-source.js'
import { expect, it, vi } from 'vitest'
import { POLICY_DENIED, QUESTION_OWNER } from '../../core/events/events.js'
import { stoppedCardQuestion } from '../../core/ports/bus-questions.js'
import { AnswerOutcomes } from '../../nodes/answer/duties/index.js'
import { CLIENT_REFUSED } from '../../ports/client/index.js'
import { sha } from '../bus/github-fake.js'

const NOW = new Date('2027-01-01T10:00:00.000Z')
const CARD = 41
const PR = 7
const LEASE: Lease = { taskKey: `answer:${CARD}:7`, queue: 'answer', cardId: CARD, pr: null, head: sha('a'), leaseGen: 1, actor: 'worker:answer:w' }
const LEASE_ON_A_PR: Lease = { ...LEASE, pr: PR }
const DETAIL = 'may it go on'
const TEXT = 'the words for the owner'
const WIDEN = 'scripts/core/card/foreign.ts'
const DECISION = 'D-441'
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

interface Stop {
  lease?: Lease
  widen?: string[]
  question?: Question | null
  decision?: string | null
}

function outcomesOver(decision: string | null = null) {
  const rounds = {
    completeTask: vi.fn<AnswerRounds['completeTask']>((_ts, _lease, _events, inTheSameCommit) => inTheSameCommit?.()),
    openOwnerWait: vi.fn<AnswerRounds['openOwnerWait']>(() => 'Q1'),
    releaseTask: vi.fn<AnswerRounds['releaseTask']>(),
    delayTask: vi.fn<AnswerRounds['delayTask']>(),
  } satisfies Partial<AnswerRounds>
  const answers = rounds as Partial<AnswerRounds> as AnswerRounds
  const outcomes = new AnswerOutcomes({ answers, clock: () => NOW, ownerMerges: () => '', silentMs: 1000 }, { ownerBoundary: () => undefined, reserved: () => [], windowDecision: () => decision })
  return { rounds, outcomes }
}

function ownersStop({ lease = LEASE, widen = [], question = null, decision = null }: Stop = {}) {
  const { rounds, outcomes } = outcomesOver(decision)
  outcomes.ownersStop(lease, DETAIL, [], TEXT, widen, question)
  return {
    payload: rounds.completeTask.mock.calls[0]![2].at(-1)!.payload,
    ask: rounds.openOwnerWait.mock.calls[0]![2],
  }
}

it('M5747c208122a8a0ba81760cf8aa24bb50dfefcfca229b130623009960eb357db', () => {
  expect(ownersStop().payload).toStrictEqual({ reason: QUESTION_OWNER, detail: DETAIL })
})

it('M640b60be9517ce5ab84706ce994a6b75c3ff48ca258f43dc7b8124e7989bcea9', () => {
  expect(ownersStop({ lease: LEASE_ON_A_PR }).ask).toHaveProperty('pr', PR)
})

it('M73ae7671062a8272494dae15bc95d0bd8803d2abf6b60321027efe2a2b7fa63b', () => {
  expect(ownersStop().ask).not.toHaveProperty('pr')
})

it('M7d027e2a90c64111e2f045a6997304800ec700b0e05b815076faf659939171a5', () => {
  expect(ownersStop({ question: QUESTION }).payload).toHaveProperty('questions', [QUESTION])
})

it('M80523ecbb42b0218cd6fc6947bdd409b4d6cd9db5699634e148be41ab636240e', () => {
  expect(ownersStop({ widen: [WIDEN] }).ask).not.toHaveProperty('decision')
})

it('M87370b566b6a77d4659d7778dc0940e5c8e2993b4c1b8204a21a557686a55c52', () => {
  expect(ownersStop({ widen: [WIDEN], decision: DECISION }).ask).toHaveProperty('decision', DECISION)
  expect(ownersStop({ widen: [WIDEN] }).ask).not.toHaveProperty('decision')
})

it('M96aa31d05400ec6daca74315d1d4e5251e3083a6ec02f2ec9004c412d5db571f', () => {
  expect(ownersStop().payload).not.toHaveProperty('questions')
})

it('Maf4ae69460f460f61a43ccd105e98833fe42dd8fbb73b655332e4a899e8d321d', () => {
  expect(ownersStop({ widen: [WIDEN] }).payload).toHaveProperty('widen', [WIDEN])
  expect(ownersStop().payload).not.toHaveProperty('widen')
})

it('Mb8dad97572a0642e058c651316cce8453b15468905549a791517fc1d071efbaf', () => {
  expect(ownersStop({ widen: [WIDEN] }).payload).toStrictEqual({ reason: QUESTION_OWNER, detail: DETAIL, widen: [WIDEN] })
})

it('Md9a6b91da27d1c6afe81c4a3071d9c70941f53a3808c04a5402a110b218aa6ed', () => {
  expect(ownersStop().ask.question).toStrictEqual(stoppedCardQuestion(CARD, TEXT))
})

it('Me2fee7aa2ca5e80b532348e995547a1094c9e4f8e882357a3edef0d7b1a0285c', () => {
  expect(ownersStop({ lease: LEASE_ON_A_PR }).ask).toHaveProperty('pr', PR)
  expect(ownersStop().ask).not.toHaveProperty('pr')
})

it('Mf4431297f936a23036b2e16b44ba72f3cad5ef58e6588ccd8bef6e39f8d94ac3', () => {
  expect(ownersStop({ question: QUESTION }).ask.question).toStrictEqual({ ...QUESTION, text: TEXT })
  expect(ownersStop().ask.question).toStrictEqual(stoppedCardQuestion(CARD, TEXT))
})

it('Mfaf65d9ad953f9233c4c525531bb8085b5362ca5194670c5316ffd4c037ec812', () => {
  expect(ownersStop({ question: QUESTION }).payload).toHaveProperty('questions', [QUESTION])
  expect(ownersStop().payload).not.toHaveProperty('questions')
})

it('M7bbf6c928c83d1e2f72a4ffde24f8fbff591251a2a4f9db852ee5b50a8e6e2ba', () => {
  const { rounds, outcomes } = outcomesOver()
  outcomes.clientRefused(LEASE, 'the client is logged out')
  expect(rounds.releaseTask).toHaveBeenCalledExactlyOnceWith(NOW.toISOString(), LEASE, CLIENT_REFUSED, [
    expect.objectContaining({ type: POLICY_DENIED, actor: 'policy', payload: { command: 'answer', kind: 'technical', reason: CLIENT_REFUSED, detail: `card #${CARD} is not answered: the client is logged out` } }),
  ])
})

it('M8020523666704f79d2ba7c56f4540e03ab2f18b11ba53a0e62a9b463dafeaf4d', () => {
  const { rounds, outcomes } = outcomesOver()
  const waiting = outcomes.waitingForAGreenMain(LEASE)
  expect(waiting).toMatchObject({ kind: 'waiting', taskKey: LEASE.taskKey, reason: 'fails_only_with_main' })
  expect(rounds.delayTask).toHaveBeenCalledExactlyOnceWith(NOW.toISOString(), LEASE, { reason: 'fails_only_with_main', until: expect.any(String) })
})
