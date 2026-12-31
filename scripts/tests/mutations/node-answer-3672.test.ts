/* eslint-disable test/prefer-lowercase-title -- card #3672 asks each title to be the id of its mutation */
import type { Question } from '../../core/ports/question.js'
import type { AnswerReadings, AnswerRounds, AnswerSlices } from '../../core/repositories/answer-repository.js'
import type { Lease } from '../../nodes/answer/answer-source.js'
import type { AnswerOutcomes } from '../../nodes/answer/duties/outcomes.js'
import type { AnswerPublishing } from '../../nodes/answer/duties/publishing.js'
import { beforeEach, expect, it, vi } from 'vitest'
import { CARD_ADMITTED, CARD_ANSWERED, CARD_CLOSED, CARD_DROPPED, CARD_STOPPED, POLICY_DENIED, QUESTION_AGENT, REVIVE_SOURCE } from '../../core/events/events.js'
import { OPEN_WAIT } from '../../core/events/stored-event.js'
import { answerSourceOf } from '../../nodes/answer/answer-source.js'
import { AnswerSources, strandedAnswerOf } from '../../nodes/answer/duties/source.js'
import { OwnerQuestions } from '../../nodes/answer/duties/stale-question.js'
import { unselectedAtHead, unselectedInTree, witnessesMovedByTheRound } from '../../nodes/answer/duties/tree.js'
import { InMemoryGit, processGit } from '../../ports/git.js'
import { sha } from '../bus/github-fake.js'

vi.mock('../../nodes/answer/answer-source.js', { spy: true })

const NOW = new Date('2027-01-01T10:00:00.000Z')
const CARD = 41
const PR = 7
const HEAD = sha('a')
const BASE = sha('b')
const LEASE: Lease = { taskKey: `answer:${CARD}:${PR}`, queue: 'answer', cardId: CARD, pr: PR, head: HEAD, leaseGen: 1, actor: 'worker:answer:w' }
const TREE = '/trees/a'
const TITLE = 'the card names this test'
const WITNESS_FILE = 'scripts/tests/card.test.ts'
const OTHER_FILE = 'scripts/tests/other.test.ts'
const BODY = `# card\n\nwitnesses: ${JSON.stringify([{ id: 'W1', run: `pnpm exec vitest run ${WITNESS_FILE}`, test: TITLE, head: 'pass', base: 'fail', proves: 'the card' }])}\n`

interface RecordedEvent {
  id: number
  type: string
  fields?: Record<string, unknown>
}

type Commits = Record<string, Record<string, string>>

function slicesOver(events: readonly RecordedEvent[]): AnswerSlices {
  return {
    where: ({ from = 0 }: { from?: number }) => slicesOver(events.filter(event => event.id >= from)),
    slice: (type: string, _fields: readonly string[], take: 'all' | 'last' = 'all') => {
      const found = events.filter(event => event.type === type).map(({ id, fields = {} }) => ({ id, pr: null, head: null, fields }))
      return take === 'last' ? found.slice(-1) : found
    },
  } as unknown as AnswerSlices
}

function readings(over: Partial<Record<keyof AnswerReadings, unknown>> = {}, events: readonly RecordedEvent[] = [], openWaits: readonly unknown[] = []): AnswerReadings {
  return {
    slices: () => slicesOver(events),
    cards: () => ({ openOwnerWaits: () => [], openDecisionWaitsOfCard: () => openWaits, closedWaitAnswersOfCard: () => [] }),
    latest: () => null,
    pullRequestOf: () => null,
    unmergedDependenciesOf: () => [],
    failsOnlyWithMain: () => false,
    decisionsInForceAt: () => [],
    decisionLinesOf: () => [],
    ...over,
  } as unknown as AnswerReadings
}

function sourcesOver(answers: AnswerReadings): AnswerSources {
  return new AnswerSources({ answers, clock: () => NOW })
}

function waitsOpenedByAnEmptyRound(lease: Lease, openWaits: readonly unknown[] = []): unknown[] {
  const openOwnerWait = vi.fn<AnswerReadings['openOwnerWait']>(() => 'Q1')
  const emptyRound = [
    { id: 1, type: CARD_STOPPED, fields: { reason: QUESTION_AGENT } },
    { id: 2, type: POLICY_DENIED, fields: { command: 'answer', reason: 'left_nothing' } },
  ]
  sourcesOver(readings({ openOwnerWait, liftHeldAtOpen: () => null, inTransaction: (work: () => unknown) => work() }, emptyRound, openWaits)).sourceOf(lease)
  return openOwnerWait.mock.calls.map(([, , ask]) => ask)
}

function gitOver(commits: Commits, mergeBase: string | Error = BASE): () => (string | undefined)[] {
  const git = new InMemoryGit(({ args }) => {
    if (args[0] === 'merge-base')
      return mergeBase
    if (args[0] === 'diff')
      return Object.keys(commits[args.at(-1)!] ?? {}).map(file => `${file}\0`).join('')
    const [commit, file] = args[1]!.split(':')
    return commits[commit!]?.[file!] ?? new Error(`no ${args[1]}`)
  })
  vi.mocked(processGit.readBytes).mockImplementation((tree, args) => git.readBytes(tree, args))
  return () => git.calls.map(({ args }) => args[0])
}

function testNamed(title: string): string {
  return `it('${title}', () => {})\n`
}

beforeEach(() => {
  vi.mocked(answerSourceOf).mockReset().mockReturnValue(null)
  const readBytes = vi.spyOn(processGit, 'readBytes')
  return () => readBytes.mockRestore()
})

it('Mef522c58c8fbc9340b64b8b9ea445a3f02ace1a0022f2bdb846e1e72d1fbbd76', () => {
  const witnessed = (verdict: string) => sourcesOver(readings({ latest: () => ({ data: { verdict, detail: 'W1 ran' } }) })).sourceOf(LEASE)
  expect(witnessed('red')).toMatchObject({ kind: 'changes', findings: [expect.stringContaining('W1 ran')] })
  expect(witnessed('green')).toBeNull()
})

it('Mcaeab7ad7c6b51ba84060e7ce90585da5fa8ede53fcb172d696aed473bf34b0e', () => {
  const revivedAndAnswered = [
    { id: 1, type: CARD_CLOSED },
    { id: 2, type: CARD_ADMITTED, fields: { source: REVIVE_SOURCE } },
    { id: 3, type: CARD_ANSWERED, fields: { session: 's', from: BASE, to: HEAD } },
  ]
  expect(strandedAnswerOf(readings({}, revivedAndAnswered), CARD, HEAD)).toEqual({ session: 's', from: BASE, to: HEAD })
  expect(strandedAnswerOf(readings({}, [...revivedAndAnswered, { id: 4, type: CARD_DROPPED }]), CARD, HEAD)).toBeNull()
})

it('M3d48222d799a8e7ea527b4c1337cd0cdd5041791759f0bae34d74a1ee89852c3', () => {
  const decisionLinesOf = vi.fn<AnswerReadings['decisionLinesOf']>(() => ['D-1: keep the name'])
  expect(sourcesOver(readings({ decisionLinesOf })).boundDecisions(LEASE)).toEqual(['D-1: keep the name'])
  expect(decisionLinesOf).toHaveBeenCalledWith(CARD, NOW)
})

it('M18e6cbeb0a95f926029f11eb6a9e4d18626670e4e9d7f31c457f6283b23c2463', () => {
  expect(waitsOpenedByAnEmptyRound({ ...LEASE, head: null }, [{ id: 'Q1', text: 'one open wait' }])).toEqual([])
})

it('Mfd210e34d2960b7e70123a3e3b58029087be0763f90a9097a64bfd53f898817a', () => {
  expect(waitsOpenedByAnEmptyRound({ ...LEASE, head: null }, [{ id: 'Q1', text: 'one open wait' }, { id: 'Q2', text: 'another one' }])).toEqual([])
})

it('Mfdaf45185a85226b5f0621a64f968c4848a934d67538f24f9c34e9e50076f618', () => {
  const [ofThePullRequest] = waitsOpenedByAnEmptyRound({ ...LEASE, head: null })
  expect(ofThePullRequest).toMatchObject({ card: CARD, pr: PR })
  const [ofTheCard] = waitsOpenedByAnEmptyRound({ ...LEASE, pr: null, head: null })
  expect(ofTheCard).toMatchObject({ card: CARD })
  expect(ofTheCard).not.toHaveProperty('pr')
})

it('Mb2fbb9db4c1749fe63331868d29524c69305a245b59de7c88dd77f6cbe3ad0a8', () => {
  const answers = {
    onAnOldCardBody: () => false,
    cards: () => ({ waitStatesAmong: () => new Map([['Q1', OPEN_WAIT]]) }),
    latest: () => null,
    events: () => [],
  } as unknown as AnswerRounds
  const denied = vi.fn<AnswerOutcomes['denied']>()
  const questions = new OwnerQuestions({ answers, clock: () => NOW, ownerMerges: () => '' }, { denied } as unknown as AnswerOutcomes, sourcesOver(answers), {} as AnswerPublishing)
  expect(questions.staleQuestion(LEASE, { record: { text: 'What does Q1 settle?' } as Question })).toBeNull()
  expect(denied).not.toHaveBeenCalled()
})

it('M0b11e5f2fcba011f44b54f004b40ee2fd1aa57493d3387f74c021292f04c780a', () => {
  gitOver({ HEAD: { [OTHER_FILE]: testNamed(TITLE) } })
  expect(unselectedAtHead(TREE, BODY)).toEqual([])
  gitOver({ HEAD: { [OTHER_FILE]: testNamed(`a longer title: ${TITLE}`) } })
  expect(unselectedAtHead(TREE, BODY)).toMatchObject([{ id: 'W1', test: TITLE }])
})

it('M013ebf219308bb7ef606774790db6495bb931dd6447123b8b7fa66f461157257', () => {
  const asked = gitOver({})
  expect(unselectedInTree(TREE, null)).toEqual([])
  expect(asked()).toEqual([])
})

it('M6308f7dff8e459187acf4649f803c2a2beff816ae2ee4bfea980869241b11cd6', () => {
  gitOver({ [HEAD]: { [OTHER_FILE]: testNamed(TITLE) } })
  expect(witnessesMovedByTheRound(TREE, BODY, null, HEAD)).toEqual([expect.stringContaining(`vitest run ${OTHER_FILE}`)])
})

it('M3a05c9961335f9d5bdfbb33c23890c112b27391203c0cafdb00267e10e724ecb', () => {
  gitOver({ [HEAD]: { [OTHER_FILE]: testNamed(TITLE) } })
  expect(witnessesMovedByTheRound(TREE, null, BASE, HEAD)).toEqual([])
})

it('M70e4e7adde4f30a10d313880e97723e0b2418ae9aa70e065ded035a206df74d8', () => {
  const asked = gitOver({ [HEAD]: { [OTHER_FILE]: testNamed(TITLE) } }, new Error('no merge base'))
  expect(witnessesMovedByTheRound(TREE, BODY, null, HEAD)).toEqual([])
  expect(asked()).toEqual(['merge-base'])
})

it('Ma249a4bf25639b5a67a0291ea594c9f1f7869854a177e71372205db50c953120', () => {
  const asked = gitOver({})
  expect(witnessesMovedByTheRound(TREE, BODY, BASE, null)).toEqual([])
  expect(asked()).toEqual([])
})

it('Mc89e1689a2a86435e06ac826340edc5b25fdb67b92ed1b46e647932cd09cc4d9', () => {
  const asked = gitOver({ [HEAD]: { [OTHER_FILE]: testNamed(TITLE) } })
  expect(witnessesMovedByTheRound(TREE, BODY, HEAD, HEAD)).toEqual([])
  expect(asked()).toEqual([])
})
