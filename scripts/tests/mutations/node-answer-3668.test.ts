/* eslint-disable test/prefer-lowercase-title -- card #3668 asks each title to be the id of its mutation */
import type { AnswerRounds } from '../../core/repositories/answer-repository.js'
import type { CardSession, Lease } from '../../nodes/answer/answer-source.js'
import type { CardTreeTools } from '../../nodes/answer/card-tree.js'
import type { AnswerTwins } from '../../nodes/answer/carried-tree.js'
import type { AnswerOutcome, AnswerOutcomes } from '../../nodes/answer/duties/index.js'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { GENERATED_FILES } from '../../core/layout/generated-files.js'
import { answerCommitMessage } from '../../nodes/answer/answer-publication.js'
import { CardTreeRefused } from '../../nodes/answer/card-tree.js'
import { CardTreeCarrier, gitTwins } from '../../nodes/answer/carried-tree.js'
import { git as treeGit } from '../../nodes/answer/duties/tree.js'
import { refusedTwinAnswer } from '../../policy/touch-scope.js'
import { sha } from '../bus/github-fake.js'

vi.mock('../../nodes/answer/duties/tree.js', { spy: true })
vi.mock('../../policy/touch-scope.js', { spy: true })

const LEASE: Lease = { taskKey: 'answer:41:7', queue: 'answer', cardId: 41, pr: null, head: sha('a'), leaseGen: 1, actor: 'worker:answer:w' }
const FILE = 'twin.json'
const TEXT = 'text of the twin'
const DERIVED = GENERATED_FILES.surface.path
const NO_SOURCE = 'no changed source of it lies outside the touches, so the window fixes the generator run in the card tree'

function cardInATemporaryTree(): CardSession {
  const worktree = mkdtempSync(path.join(tmpdir(), 'node-answer-3668-'))
  onTestFinished(() => rmSync(worktree, { recursive: true, force: true }))
  return { session: 'card-session', worktree, branch: 'feat/a' }
}

function twins(): AnswerTwins {
  return gitTwins({ bodyOf: () => null } as Partial<AnswerRounds> as AnswerRounds, {} as CardTreeTools)
}

function gitFailsOn(command: string): void {
  vi.mocked(treeGit).mockImplementation((_worktree, args) => {
    if (args[0] === command)
      throw new Error(`git ${command} failed`)
    return ''
  })
}

function dropIn(card: CardSession): void {
  twins().tree(card, LEASE.cardId).drop([FILE])
}

function writeIn(card: CardSession, text: string | null): void {
  twins().tree(card, LEASE.cardId).write(FILE, text)
}

function twinOf(card: CardSession): string | null {
  const file = path.join(card.worktree, FILE)
  return existsSync(file) ? readFileSync(file, 'utf8') : null
}

function carrierOf(answers: Partial<AnswerRounds>, outcomes: Partial<AnswerOutcomes> = {}): CardTreeCarrier {
  return new CardTreeCarrier({
    answers: answers as AnswerRounds,
    silentMs: 1000,
    trees: {} as CardTreeTools,
    liveSession: () => null,
    changedInTheTree: () => [],
  }, outcomes as AnswerOutcomes)
}

function unconvergedLineOf(sources: string[]): string | undefined {
  vi.mocked(refusedTwinAnswer).mockReturnValue({ kind: 'window', twins: [DERIVED], sources, detail: 'it differs' })
  const stopped = vi.fn<AnswerOutcomes['stopped']>(() => ({}) as AnswerOutcome)
  const cards = { admittedBodyOf: () => ({ admission_event_id: 1, touches: '[]', creates: '[]' }) } as unknown as ReturnType<AnswerRounds['cards']>
  const card: CardSession = { session: 'card-session', worktree: '/trees/a', branch: 'feat/a' }
  carrierOf({ cards: () => cards, events: () => [] }, { stopped }).twinOnlyStop(LEASE, [DERIVED], 'outside the touches', null, card)
  return stopped.mock.calls[0]?.[2]
}

function unconvergedLine(source: string): string {
  return `card #${LEASE.cardId}: the answer left changes to the derived ${DERIVED}; the bus dropped them and reran the generator, which does not reproduce the file (it differs); ${source} (D-592)`
}

function outsideSource(sources: string): string {
  return `the source ${sources} lies outside the touches, so the window widens the touches to it or drops that change`
}

function treeWhoseReadThrows(error: Error): ReturnType<CardTreeCarrier['tree']> {
  const pullRequestsOf = (): never => {
    throw error
  }
  return carrierOf({ pullRequestsOf }).tree(LEASE)
}

beforeEach(() => {
  vi.mocked(treeGit).mockReset().mockReturnValue('')
  vi.mocked(refusedTwinAnswer).mockReset()
})

it('M4b83dd12c4c73e8067bdb5f14b458e8e7eaa79acacd40be73c70aac808061436', () => {
  const card = cardInATemporaryTree()
  writeIn(card, TEXT)
  dropIn(card)
  expect(vi.mocked(treeGit)).toHaveBeenLastCalledWith(card.worktree, ['checkout', 'HEAD', '--', FILE])
  expect(twinOf(card)).toBe(TEXT)
})

it('Mb540e28dd21eb462b6c2fcbd7b4b16048153f8cd82aefa7a01c2dd3dd89ff9e5', () => {
  const card = cardInATemporaryTree()
  writeFileSync(path.join(card.worktree, FILE), TEXT)
  gitFailsOn('cat-file')
  dropIn(card)
  expect(twinOf(card)).toBeNull()
})

it('Mc79bc26f27d00fbc6dcbfbff30bd05391045f14ba1bcc5d3e9615fda4369935a', () => {
  const card = cardInATemporaryTree()
  gitFailsOn('cat-file')
  expect(() => dropIn(card)).not.toThrow()
})

it('M9baf767a873cdc69f11cf6a1bdf6284a0a5038cbb512344a8f0401516103ba2d', () => {
  const card = cardInATemporaryTree()
  writeIn(card, TEXT)
  expect(twinOf(card)).toBe(TEXT)
})

it('Mbe0d2a00689174f376f50f29ed381722a1d72a8d93041287123c1e60239f618a', () => {
  const card = cardInATemporaryTree()
  writeFileSync(path.join(card.worktree, FILE), TEXT)
  writeIn(card, null)
  expect(twinOf(card)).toBeNull()
})

it('Md938c03300d0cdfc496e119aa1b281cbf06739767624fc640d93d800401ac7ff', () => {
  const card = cardInATemporaryTree()
  writeIn(card, TEXT)
  expect(twinOf(card)).toBe(TEXT)
  writeIn(card, null)
  expect(twinOf(card)).toBeNull()
})

it('Mec548bf1665c3bc727c12f8b7697542bafa899fe5a660e0120166235a5818d7b', () => {
  const card = cardInATemporaryTree()
  expect(() => writeIn(card, null)).not.toThrow()
})

it('Mc5ad056f5af4303507663384fa4cfd5431bdf23c0af8ce3fab89c6ec5a9b63f6', () => {
  const card = cardInATemporaryTree()
  twins().commit(card, LEASE, [])
  expect(vi.mocked(treeGit)).toHaveBeenCalledWith(card.worktree, ['commit', '-q', '-m', answerCommitMessage(LEASE)])
})

it('Md9c15371d0194d6c8e404b948ea46ac72fced68620186f09ccd6932e57b31458', () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  onTestFinished(() => error.mockRestore())
  gitFailsOn('push')
  expect(twins().commit(cardInATemporaryTree(), LEASE, [])).toBeNull()
  expect(error).toHaveBeenCalledWith(expect.stringContaining(`card #${LEASE.cardId}: the regenerated twin was not pushed: git push failed`))
})

it('M0eac338132024b6b3f10604e0644e0767720c72e1b22e3c3e6bce8ef061ff3bd', () => {
  expect(unconvergedLineOf([])).toBe(unconvergedLine(NO_SOURCE))
})

it('M231a5027768ee87128b6da370d58c62800566ec8f821056a8911189eaba52876', () => {
  expect(unconvergedLineOf(['src/a.ts', 'src/b.ts'])).toBe(unconvergedLine(outsideSource('src/a.ts, src/b.ts')))
})

it('M41a3b3e1745c29833952d83520b7da7b5610f41868a5d0e97c8778b25d907c2c', () => {
  expect(unconvergedLineOf(['src/a.ts'])).toBe(unconvergedLine(outsideSource('src/a.ts')))
})

it('M5d8aebf1b36902c6bb72b6569214e0b67afe3bda265a5b8f373501244fb80c5c', () => {
  expect(unconvergedLineOf([])).toBe(unconvergedLine(NO_SOURCE))
})

it('M4a246bab7bba656b8878bcfc9d9754a03b9fbf0ca9e06e2fc552690bd3c6221b', () => {
  const detail = `the tree of card #${LEASE.cardId} could not be recreated: the disk is full`
  expect(treeWhoseReadThrows(new Error('the disk is full'))).toEqual({ kind: 'technical', reason: 'answer_failed', detail })
})

it('Mdc82555c984e34e6bbe098a2b2cfc534acf6b0829435696f90aec9418a6bd18f', () => {
  const detail = 'the tree is on another branch'
  expect(treeWhoseReadThrows(new CardTreeRefused(detail))).toEqual({ kind: 'technical', reason: 'answer_failed', detail })
})
