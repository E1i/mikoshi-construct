/* eslint-disable test/prefer-lowercase-title -- card #3660 asks each title to be the id of its mutation */
import type { AnswerCandidate, AnswerRepository, AnswerRounds, AnswerSlices, AnswerSql } from '../../core/repositories/answer-repository.js'
import type { AnswerParts } from '../../nodes/answer/answer-candidates.js'
import type { Lease } from '../../nodes/answer/answer-source.js'
import type { Answerer } from '../../nodes/answer/answerer-contract.js'
import { DatabaseSync } from 'node:sqlite'
import { expect, it, onTestFinished, vi } from 'vitest'
import { CLOSED_CARD } from '../../core/card/card-automaton.js'
import { CARD_ANSWERED, CARD_STOPPED, REVIEW_RECORDED } from '../../core/events/events.js'
import { QUEUED, Rejection } from '../../core/events/stored-event.js'
import { answerToResumeAfterAmend } from '../../nodes/answer/amended-stop.js'
import { answerCandidates } from '../../nodes/answer/answer-candidates.js'
import { AnswerExecutor } from '../../nodes/answer/answer-executor.js'
import { answerCandidatesOf } from '../bus/answer-detection.js'
import { busOnFakeStore } from '../bus/bus-fake.js'
import { sha } from '../bus/github-fake.js'
import { mergeBench } from '../bus/merge-bench.js'

const NOW = new Date('2026-12-31T00:00:00.000Z')
const TS = NOW.toISOString()
const CARD = 41
const STOP = 5
const HEAD = sha('a')
const KEPT = 'scripts/a.ts'
const ADDED = 'scripts/b.ts'
const SETTLED = `the stop ${STOP} is settled`
const LEASE: Lease = { taskKey: `answer:${CARD}:5`, queue: 'answer', cardId: CARD, pr: null, head: null, leaseGen: 1, actor: 'worker:answer:w' }
const NO_PR = 101
const NO_HEAD = 102
const FAILS_WITH_MAIN = 103
const FAILS_ALONE = 104
const PR_THAT_FAILS_ALONE = 4
const RED_ROWS: AnswerCandidate[] = [
  { pr: null, card_id: NO_PR, head: HEAD },
  { pr: 2, card_id: NO_HEAD, head: null },
  { pr: 3, card_id: FAILS_WITH_MAIN, head: HEAD },
  { pr: PR_THAT_FAILS_ALONE, card_id: FAILS_ALONE, head: HEAD },
]

interface Admitted {
  touches: string[]
  creates: string[]
}

interface CardEvent {
  id: number
  type: string
  card: number
  fields: Record<string, unknown>
}

interface AnswerWorld {
  red?: AnswerCandidate[]
  states?: [number, string][]
  events?: CardEvent[]
}

function resumedAfter(widen: unknown[], delta: string | null, admitted: Admitted = { touches: [], creates: [] }): unknown {
  const cards = { admittedBodyOf: () => ({ admission_event_id: 9, ...admitted }) } as unknown as ReturnType<AnswerRounds['cards']>
  const answers = { cards: () => cards, events: () => [], latest: () => null, latestAnswerOf: () => null } as Partial<AnswerRounds> as AnswerRounds
  return answerToResumeAfterAmend(answers, CARD, { id: STOP, payload: JSON.stringify({ widen }) }, delta)
}

function slicesOver(events: readonly CardEvent[]): AnswerSlices {
  return {
    where: ({ card }) => slicesOver(events.filter(event => card === undefined || event.card === card)),
    slice: type => events.filter(event => event.type === type).map(({ id, fields }) => ({ id, pr: null, head: null, fields })) as ReturnType<AnswerSlices['slice']>,
  }
}

const SQL: AnswerSql = {
  eventsWhere: () => 'SELECT 1',
  latestEventIdWhere: () => '1',
  anOpenQuestion: () => '1',
  cardBodyShaOf: () => 'NULL',
  latestTurnOf: () => '1',
  answerCardBodyOf: () => undefined,
  keyOf: task => `answer:${task.cardId}`,
  aRerunDue: '0',
  heldByADependency: '0',
  launchStopKey: 'launch-stop',
  mergeRefused: 'merge_refused',
}

function rowsOpenedAndCardsPlanned({ red = [], states = [], events = [] }: AnswerWorld): { opened: AnswerCandidate[], planned: number[] } {
  const opened: AnswerCandidate[] = []
  const cards = { linkedPrs: () => new Map(), cardBodyLanes: () => [], openOwnerWaits: () => [] } as unknown as ReturnType<AnswerRepository['cards']>
  const nobodyHolds = {
    mergedCards: () => [],
    allTasks: () => [],
    lastPer: () => events.map(({ id, type, card }) => ({ id, type, card_id: card, ts: TS })),
    cardsWithAState: () => new Map(states),
    cardsAmong: () => new Map(states.map(([card, state]) => [card, { state, pr: null }])),
  } as unknown as ReturnType<AnswerRepository['nobodyHolds']>
  const answers = {
    answerTasks: () => [],
    mergedCards: () => [],
    journal: () => ({ events: () => [], lastPer: () => [] }),
    cards: () => cards,
    nobodyHolds: () => nobodyHolds,
    slices: () => slicesOver(events),
    shiftCardBodyOf: () => ({ card_body: 'the body sha' }),
    candidatesOf: query => query.includes(`ci = 'red'`) ? red : [],
    failsOnlyWithMain: pr => pr !== PR_THAT_FAILS_ALONE,
    openAnswers: (_ts, rows) => {
      opened.push(...rows)
      return rows.map(row => ({ queue: 'answer', cardId: row.card_id }))
    },
    decisionsAt: () => [],
    continued: planned => [...planned],
  } as Partial<AnswerRepository> as AnswerRepository
  const parts: AnswerParts = { bus: SQL, answers: () => answers, answered: () => '0', windowWho: 'window' }
  const planned = answerCandidates(answers, TS, parts).map(task => task.cardId)
  return { opened, planned }
}

function cardsAnsweredOnRedCi(...cards: number[]): number[] {
  return rowsOpenedAndCardsPlanned({ red: RED_ROWS.filter(row => cards.includes(row.card_id)) }).planned
}

it('M6eb5b54fd576a2f48f628bc691f6a63660a43e0110179b0b7fc4c6d208c42d7a', () => {
  expect(resumedAfter([KEPT, ''], `${KEPT},`)).toContain(`the stop ${STOP} stays`)
})

it('Me2b9e07eae20caed8b37ff81499e72a3fbec5857369671b13001f16b3add4d35', () => {
  expect(resumedAfter([KEPT, ADDED], `+${KEPT}, +${ADDED}`)).toContain(SETTLED)
})

it('Ma5bb988e49dde897a2c249c4c0918b4ce00be9b779a181cdf720fc0b47d16d39', () => {
  expect(resumedAfter([7], null)).toContain('waits for the owner\'s answer to its question')
})

it('Med1db53736bcd0d7359ecea7ee5dae4d44865b57110dae6a8d88f5b283cd5145', () => {
  expect(resumedAfter([KEPT], null, { touches: [KEPT], creates: [] })).toContain(SETTLED)
})

it('Mf704dbc62ade5000b21b8a0452799a9fc173443804fcd07ce23c98aff2fde163', () => {
  expect(resumedAfter([KEPT], null, { touches: [], creates: [KEPT] })).toContain(SETTLED)
})

it('Mc355696b1b5d83cfad29893098a8f8b1722ed467e7144f98f5225219764fdfb0', () => {
  const bench = mergeBench()
  onTestFinished(bench.close)
  const { appendEvent } = busOnFakeStore(DatabaseSync, Rejection)
  for (const verdict of ['changes', 'pass'])
    appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: REVIEW_RECORDED, actor: `worker:review:${verdict}`, cardId: 1090, pr: 990, head: HEAD, dedupeKey: `${REVIEW_RECORDED}:${verdict}`, payload: { head: HEAD, verdict, reviewer_session: verdict, findings: [] }, legacy: false })
  bench.gitHub.open({ number: 990, required: 'failure', failed: ['lint'], review: 'success' })
  bench.tick()

  const found = answerCandidatesOf(bench.db, bench.clock.now().toISOString())
  expect(found.map(({ cardId, pr, action }) => ({ cardId, pr, action }))).toEqual([{ cardId: 1090, pr: 990, action: undefined }])
})

it('M09a5b5f6951b2cb34a748b282b07578864075e953feee3bdeeb84a066e1d3d3f', () => {
  expect(cardsAnsweredOnRedCi(FAILS_WITH_MAIN, FAILS_ALONE)).toEqual([FAILS_ALONE])
})

it('M1a18624cc08c32e382c7b4e60a0339fb7a4a6468eaa22e9a3d65b429effd7f1e', () => {
  expect(cardsAnsweredOnRedCi(NO_PR, NO_HEAD)).toEqual([NO_PR, NO_HEAD])
})

it('M433d9cde07a3505a908bb27384d15f81038306ef2a01d9d2f53936deb85e3ae6', () => {
  expect(cardsAnsweredOnRedCi(FAILS_ALONE)).toEqual([FAILS_ALONE])
})

it('M47bd097050e4c457b12d25d55c650226e1d60a12ada76cb6d8102a06d6c731f3', () => {
  expect(cardsAnsweredOnRedCi(NO_HEAD)).toEqual([NO_HEAD])
})

it('M82ef7552053f1a2c7278c21be1e43f503efe7b98bcfaefc03a0605cbdc3e96bd', () => {
  expect(cardsAnsweredOnRedCi(FAILS_WITH_MAIN)).toEqual([])
})

it('Maa7be7fd2008507028439b425bc5776f0d7e8320a75b874064b6366831ca5546', () => {
  expect(cardsAnsweredOnRedCi(NO_PR, FAILS_WITH_MAIN)).toEqual([NO_PR])
})

it('Mca3324f4399722e9ff3b4bd5b5eefdf18b9ed2bcefbf14cdbb0b1d12bdb76e5a', () => {
  const answered: CardEvent = { id: 3, type: CARD_ANSWERED, card: CARD, fields: { session: 's1', from: null, to: HEAD } }
  const { opened } = rowsOpenedAndCardsPlanned({ states: [[CARD, 'started']], events: [answered] })
  expect(opened).toEqual([{ pr: null, card_id: CARD, head: HEAD, card_body: 'the body sha' }])
})

it('Mb083f17066a3297331323b0bd667be7279eb76086a2d95b4296fb12e897a52fc', () => {
  const { opened, planned } = rowsOpenedAndCardsPlanned({ red: RED_ROWS.filter(row => [NO_PR, FAILS_ALONE].includes(row.card_id)), states: [[FAILS_ALONE, CLOSED_CARD]] })
  expect(opened.map(row => row.card_id)).toEqual([NO_PR, FAILS_ALONE])
  expect(planned).toEqual([NO_PR])
})

it('Md4a752a1b59b2428b747ce21d7fffdcd36e993edca5eceac696eddded4854b99', async () => {
  const cards = { downgradeWaitOpenOn: () => true } as unknown as ReturnType<AnswerRounds['cards']>
  const answers = {
    cards: () => cards,
    assertHeld: () => {},
    onAnOldCardBody: () => false,
    answeredCauseOf: () => ({ cause: `${CARD_STOPPED} 5`, push: 8, head: HEAD }),
    isStaleLease: () => false,
    supersedeLease: () => QUEUED,
    failTask: () => QUEUED,
    downgradeWaitOpen: 'downgrade_wait_open',
  } as Partial<AnswerRounds> as AnswerRounds
  const answerer = vi.fn<Answerer>()
  const executor = new AnswerExecutor({ answers, answerer, trees: { home: '/trees', exists: () => true, branchOf: () => 'feat/a', recreate: () => {}, bringTo: () => {} }, ownerMerges: () => '', clock: () => NOW, silentMs: 1000, liveSession: () => null })
  expect(await executor.answer(LEASE)).toMatchObject({ kind: 'denied', denial: { reason: 'answered_cause' } })
  expect(answerer).not.toHaveBeenCalled()
})
