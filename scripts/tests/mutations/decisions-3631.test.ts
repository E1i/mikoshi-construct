/* eslint-disable test/prefer-lowercase-title -- card #3631 asks each title to be the id of its mutation */
import type { CardDecisionTurn, CardSql, ContinuationReads } from '../../core/decisions/card-decisions.js'
import type { DecisionReads } from '../../core/decisions/decision-tables.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { cardDecisionTurn, oneContinuationPerCard } from '../../core/decisions/card-decisions.js'
import { decisionReadsOf } from '../../core/decisions/decision-tables.js'
import { CARD_STOPPED, DECISION_RECORDED, QUESTION_AGENT, QUESTION_OWNER } from '../../core/events/events.js'

type StoredAnswer = ReturnType<ContinuationReads['answers']>[number]
type JournalEvent = ReturnType<ContinuationReads['events']>[number]

const [CARD, PR, DECISION, LEASE] = [3631, 70, 7, 4]
const [STOP, DECIDED_AT] = [10, 20]
const HEAD = 'a'.repeat(40)
const TEXT = 'keep the lock.'
const DECIDED: JournalEvent = { id: DECIDED_AT, type: DECISION_RECORDED, dedupe_key: `${DECISION_RECORDED}:${DECISION}`, data: null }
const OPEN_PR = { pr: PR, head: HEAD }

interface CardState {
  notAWindowCard?: string
  downgradeWaitOpen?: string
  stop?: JournalEvent
  writer?: StoredAnswer
  answers?: readonly StoredAnswer[]
  openPr?: typeof OPEN_PR | null
}

interface StoredRow {
  id: number
  scope?: string | null
  release?: string | null
}

let db: DatabaseSync

beforeEach(() => {
  db = new DatabaseSync(':memory:')
})

afterEach(() => db.close())

function answerTask(over: Partial<StoredAnswer> = {}): StoredAnswer {
  return { task_key: `answer:${CARD}:round-1`, queue: 'answer', card_id: CARD, pr: PR, state: 'completed', lease_gen: LEASE, ...over }
}

function stopFor(reason: string, over: Partial<JournalEvent> = {}): JournalEvent {
  return { id: STOP, type: CARD_STOPPED, dedupe_key: `${CARD_STOPPED}:session`, data: { reason }, ...over }
}

function ownerStopWrittenBy(writer: StoredAnswer, leaseGen = writer.lease_gen): CardState {
  return { stop: stopFor(QUESTION_OWNER, { dedupe_key: `${CARD_STOPPED}:${writer.task_key}:${leaseGen}` }), writer }
}

function turnOf({ notAWindowCard = '1', downgradeWaitOpen = '0', stop, writer, answers = [], openPr = OPEN_PR }: CardState): CardDecisionTurn | null {
  const journal = stop === undefined ? [DECIDED] : [DECIDED, stop]
  const sql: CardSql = {
    cardBody: card => `'body of ' || ${card}`,
    latestTurn: () => stop === undefined ? 'NULL' : String(stop.id),
    notAWindowCard: () => notAWindowCard,
    downgradeWaitOpenOn: () => downgradeWaitOpen,
  }
  const reads: ContinuationReads = {
    events: (_, { types, keys, ids }) => journal.filter(event => (types?.includes(event.type) ?? true) && (keys?.includes(event.dedupe_key) ?? true) && (ids?.includes(event.id) ?? true)),
    taskOf: (_, taskKey) => writer?.task_key === taskKey ? writer : null,
    answersOfCard: () => answers,
    answers: () => answers,
    openPrOf: () => openPr,
  }
  return cardDecisionTurn(db, sql, reads, DECISION, CARD)
}

function decisionsStored(rows: readonly StoredRow[]): DecisionReads {
  db.exec('CREATE TABLE decisions (decision_id INTEGER PRIMARY KEY, text TEXT, scope TEXT, source TEXT, event_id INTEGER, until TEXT, release TEXT)')
  for (const { id, scope = '[]', release = null } of rows)
    db.prepare('INSERT INTO decisions VALUES (?, ?, ?, ?, ?, NULL, ?)').run(id, TEXT, scope, 'owner', DECIDED_AT, release)
  return decisionReadsOf(db)
}

it('M8dab657eaf58c98264c9f06226df0b60a30c287641c5ba70cc6fc6d0151f1d47', () => {
  expect(turnOf({ notAWindowCard: '1' })).not.toBeNull()
  expect(turnOf({ notAWindowCard: '0' })).toBeNull()
  expect(turnOf({ notAWindowCard: 'NULL' })).toBeNull()
})

it('M48e0394d7bdf31737c0744fde43305085488759b52b7fe4f77b7603db8146760', () => {
  expect(turnOf({ downgradeWaitOpen: '0' })).not.toBeNull()
  expect(turnOf({ downgradeWaitOpen: '1' })).toBeNull()
  expect(turnOf({ downgradeWaitOpen: 'NULL' })).toBeNull()
})

it('M1dba62e3b107fc29e4d99349ba3b0c5eb3a52f31664b39eb078dbdc8bf3f4165', () => {
  expect(turnOf(ownerStopWrittenBy(answerTask()))).toMatchObject({ owner_stop: null })
  expect(turnOf(ownerStopWrittenBy(answerTask({ task_key: `answer:${CARD}:stop-9` })))).toMatchObject({ owner_stop: STOP })
})

it('Maf306ab33c7776a705e9f32f7662315d6b57744149d0814225aaccc983d76de0', () => {
  expect(turnOf(ownerStopWrittenBy(answerTask(), LEASE))).toMatchObject({ owner_stop: null })
  expect(turnOf(ownerStopWrittenBy(answerTask(), LEASE - 1))).toMatchObject({ owner_stop: STOP })
})

it('Mfa41f86636cfc0d2fea45bd2754e475e0260348a3fefe98314a1007a76b2c1a2', () => {
  expect(turnOf(ownerStopWrittenBy(answerTask({ pr: PR })))).toMatchObject({ owner_stop: null })
  expect(turnOf(ownerStopWrittenBy(answerTask({ pr: null })))).toMatchObject({ owner_stop: STOP })
})

it('M4a3a4c599c2eaf526b186b806d4cf40dedfd7bc16bab25399e7689005f6fed03', () => {
  expect(turnOf({ stop: stopFor(QUESTION_AGENT) })).toMatchObject({ pr: PR, owner_stop: STOP })
  expect(turnOf({ stop: stopFor(QUESTION_AGENT), openPr: null })).toMatchObject({ pr: null, owner_stop: null })
})

it('Mf083b317fd60c30e694ef0a428f891bf2e702dc969620bc0a7aaa716a0ddbba5', () => {
  expect(turnOf({ stop: stopFor(QUESTION_OWNER, { id: DECIDED_AT - 1 }) })).toMatchObject({ owner_stop: DECIDED_AT - 1 })
  expect(turnOf({ stop: stopFor(QUESTION_OWNER, { id: DECIDED_AT + 1 }) })).toMatchObject({ owner_stop: null })
})

it('M7244e1d0edd3e3d08627e6e644f2105c3af84d6a11ec0d28e1eaf1686a704e14', () => {
  const withATaskOfTheDecision = (state: string): CardState => ({ answers: [answerTask({ task_key: `answer:${CARD}:decision-${DECISION}`, state })] })
  expect(turnOf(withATaskOfTheDecision('completed'))).toBeNull()
  expect(turnOf(withATaskOfTheDecision('superseded'))).toMatchObject({ decision: DECISION })
  expect(turnOf(withATaskOfTheDecision('withdrawn'))).toMatchObject({ decision: DECISION })
})

it('M1814ba7484738ad717c6a04c9fcac095b1d8a09f1c4e8a0bf92350f6e935b816', () => {
  expect(turnOf({ notAWindowCard: '1', downgradeWaitOpen: '0' })).not.toBeNull()
  expect(turnOf({ notAWindowCard: '0', downgradeWaitOpen: '0' })).toBeNull()
})

it('M2034f6fac15878eebcb92b1ee26e166bcfb77a1cf107fdf627e6a049662ffb90', () => {
  const decided = [{ cardId: CARD, decision: DECISION }]
  const answerOfTheStop = (state: string): StoredAnswer => answerTask({ task_key: `answer:${CARD}:stop-${STOP}`, state })
  const answerEndedBetweenTheReads = (stateAtTheFirstRead: string): ContinuationReads => ({
    events: () => [],
    taskOf: () => null,
    answersOfCard: () => [answerOfTheStop(stateAtTheFirstRead)],
    answers: () => [answerOfTheStop('completed')],
    openPrOf: () => null,
  })
  const continuedAfter = (state: string): unknown => oneContinuationPerCard(db, [{ cardId: CARD, stop: STOP }], decided, answerEndedBetweenTheReads(state))
  expect(continuedAfter('completed')).toEqual(decided)
  expect(continuedAfter('leased')).toEqual([])
  expect(continuedAfter('queued')).toEqual([])
})

it('M77c460d8fa4eb218b5aaa1d709d3bd88438b5650693c3e29b3827ddbe65cdd6a', () => {
  const reads = decisionsStored([{ id: 1, scope: `[${CARD}]` }, { id: 2, scope: null }])
  expect(reads.inForce().map(decision => decision.cards)).toEqual([[CARD], []])
})

it('M1c4d0c8a990050df0a0d396f59ff74b1f55afc88bb38b9e8349648030a37a32e', () => {
  const [bound, unbound] = decisionsStored([{ id: 1, release: '0.53' }, { id: 2 }]).inForce()
  expect(bound).toHaveProperty('release', '0.53')
  expect(unbound).not.toHaveProperty('release')
})

it('M292af957743bb876045dd4998d52682eb84dc6698cad59a6962fa2cc48c878db', () => {
  const [unbound] = decisionsStored([{ id: 1, release: null }]).inForce()
  expect(unbound).toStrictEqual({ decisionId: 1, text: TEXT, cards: [], source: 'owner', until: null })
})

it('M2cc763d22480dea390523f7dc05ec37db9db2674459c688abfd7b9ae473bf73b', () => {
  const [bound] = decisionsStored([{ id: 1, release: '0.53' }]).inForce()
  expect(bound).toStrictEqual({ decisionId: 1, text: TEXT, cards: [], source: 'owner', until: null, release: '0.53' })
})

it('M45e451f5767fca78009290c83276276997e7a93628e11bb2e2c407b31ad1ff7c', () => {
  const reads = decisionsStored([{ id: DECISION }])
  expect(reads.recordedAfter(DECISION, DECIDED_AT - 1)).toBe(true)
  expect(reads.recordedAfter(DECISION, DECIDED_AT)).toBe(false)
})
