/* eslint-disable test/prefer-lowercase-title -- card #3667 asks each title to be the id of its mutation */
import type { AnswerRounds } from '../../core/repositories/answer-repository.js'
import type { CardSession, Lease } from '../../nodes/answer/answer-source.js'
import type { CardTreeTools } from '../../nodes/answer/card-tree.js'
import type { AnswerOutcome, AnswerOutcomes } from '../../nodes/answer/duties/index.js'
import { beforeEach, expect, it, vi } from 'vitest'
import { GENERATED_FILES } from '../../core/layout/generated-files.js'
import { CardTreeCarrier, derivedAtTheBranchBase, inHead } from '../../nodes/answer/carried-tree.js'
import { git as treeGit } from '../../nodes/answer/duties/tree.js'
import { sha } from '../bus/github-fake.js'

vi.mock('../../nodes/answer/duties/tree.js', { spy: true })

const CARD: CardSession = { session: 'card-session', worktree: '/trees/a', branch: 'feat/a' }
const LEASE: Lease = { taskKey: 'answer:41:7', queue: 'answer', cardId: 41, pr: 7, head: sha('a'), leaseGen: 1, actor: 'worker:answer:w' }
const BASE = sha('b')
const DERIVED = GENERATED_FILES.surface.path
const OTHER_DERIVED = GENERATED_FILES.factory.path
const PLAIN = 'scripts/outside.ts'
const REFUSAL = 'outside the touches'
const KEPT = 'the changes stay uncommitted in the card tree until they are dropped'
const NEVER_WIDENED = 'that the touches never widen to: the rerun of the generator did not reproduce the change, or the change grows the file, and growth is the owner\'s (D-592)'
const NOTE_OF_NONE = `${REFUSAL}; ${KEPT}`
const NOTE_OF_ONE = `${REFUSAL}; ${DERIVED} is a derived file ${NEVER_WIDENED}; ${KEPT}`
const NOTE_OF_TWO = `${REFUSAL}; ${DERIVED}, ${OTHER_DERIVED} are derived files ${NEVER_WIDENED}; ${KEPT}`

function gitSays(diff: string): void {
  vi.mocked(treeGit).mockImplementation((_worktree, args) => args[0] === 'merge-base' ? `${BASE}\n` : diff)
}

function gitFails(): void {
  vi.mocked(treeGit).mockImplementation(() => {
    throw new Error('git failed')
  })
}

function stopNoteOf(refused: readonly string[]): string | undefined {
  const ownersStop = vi.fn<AnswerOutcomes['ownersStop']>(() => ({}) as AnswerOutcome)
  const cards = { admittedBodyOf: () => null } as Partial<ReturnType<AnswerRounds['cards']>> as ReturnType<AnswerRounds['cards']>
  const carrier = new CardTreeCarrier({
    answers: { cards: () => cards } as Partial<AnswerRounds> as AnswerRounds,
    silentMs: 1000,
    trees: {} as CardTreeTools,
    liveSession: () => null,
  }, { ownersStop } as Partial<AnswerOutcomes> as AnswerOutcomes)
  carrier.twinOnlyStop(LEASE, refused, REFUSAL, null, CARD)
  return ownersStop.mock.calls[0]?.[1]
}

beforeEach(() => {
  vi.mocked(treeGit).mockReset()
  gitSays('')
})

it('Mb3858abfda7f81c84b101de5a36afc82cc8948270dc23eb5845661302d8ea33a', () => {
  expect(derivedAtTheBranchBase(CARD.worktree, DERIVED)).toBe(true)
  expect(derivedAtTheBranchBase(CARD.worktree, PLAIN)).toBe(false)
})

it('M892f4603727d9a78f5d92f043167449fa7b183dcfa2ec843d0a7ee7398e410f3', () => {
  expect(derivedAtTheBranchBase(CARD.worktree, PLAIN)).toBe(false)
  gitFails()
  expect(derivedAtTheBranchBase(CARD.worktree, DERIVED)).toBe(false)
  expect(inHead(CARD.worktree, PLAIN)).toBe(false)
})

it('M941cef3056c329c50cb41a8459f2351f9842767f23a41e946e0d331016c541a5', () => {
  derivedAtTheBranchBase(CARD.worktree, DERIVED)
  expect(vi.mocked(treeGit)).toHaveBeenLastCalledWith(CARD.worktree, ['diff', '--name-only', BASE, '--', DERIVED])
})

it('M5173db7f7a0a9c9b9ac97fa4540db22b1606b0785005269649c5a3d526ffa388', () => {
  gitSays('\n')
  expect(derivedAtTheBranchBase(CARD.worktree, DERIVED)).toBe(true)
})

it('M53b49e878584e56093eac4bdf441956494466d5363d133b2307812f87f00021d', () => {
  gitSays(`${DERIVED}\n`)
  expect(derivedAtTheBranchBase(CARD.worktree, DERIVED)).toBe(false)
})

it('M5752b2d880a6f7303da8c283854f5b4ba9b694e0380f30cf07aed7662d034db3', () => {
  expect(stopNoteOf([PLAIN, DERIVED])).toBe(NOTE_OF_ONE)
})

it('M371235790f89ba817afd43a758d1783f8d3e8822e2b64ffaa8748568325bd6e5', () => {
  expect(stopNoteOf([DERIVED])).toBe(NOTE_OF_ONE)
})

it('M5b847101419fa04bcc5352c6528a80907ae2e259512a9c25faff6626c48a064c', () => {
  expect(stopNoteOf([DERIVED])).toBe(NOTE_OF_ONE)
})

it('M831f2efdb80fc48f7d610a658c5263601aef3e84a384b5930156ee2f285f4dcb', () => {
  expect(stopNoteOf([DERIVED])).toBe(NOTE_OF_ONE)
})

it('M9411ecadbacc405c5ca096bdc8497544f5c5be6d20aa018317782fd07072047d', () => {
  expect(stopNoteOf([DERIVED])).toBe(NOTE_OF_ONE)
})

it('Maefc21e9430686da52f47e2a1f7d2004bee3cbb4a294034144d9fbdc744dcd0c', () => {
  expect(stopNoteOf([DERIVED, OTHER_DERIVED])).toBe(NOTE_OF_TWO)
})

it('Mbd3e4b8308a3c675e646e71b5f6e43ec5cef79af48bd6bfcbde1e4b63c876af8', () => {
  expect(stopNoteOf([DERIVED, OTHER_DERIVED])).toBe(NOTE_OF_TWO)
})

it('Med00a164a9f138dbfc1d9814496721b1891d0084dd31cff2f933ff0f81f04be1', () => {
  expect(stopNoteOf([DERIVED])).toBe(NOTE_OF_ONE)
})

it('Medb021f7dd99e2267962c69d69252b4fef9e3e824ba0aea2a2e7d0611e4e7c20', () => {
  expect(stopNoteOf([PLAIN])).toBe(NOTE_OF_NONE)
})

it('M0c3a7f2266edf1f7071e4bab9fa0b1c11f779d2650ebdc65339a15f0e445e53a', () => {
  expect(inHead(CARD.worktree, PLAIN)).toBe(true)
})
