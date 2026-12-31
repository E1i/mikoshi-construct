/* eslint-disable test/prefer-lowercase-title -- card #3639 asks each title to be the id of its mutation */
import type { DecisionRepository, InForceRow, RecordedEntry } from '../../core/decisions/decision-tables.js'
import type { StoredEvent } from '../../core/events/stored-event.js'
import { expect, it } from 'vitest'
import { OWNER } from '../../core/decisions/inbox.js'
import { DECISION_RECORDED, DECISIONS_IMPORTED } from '../../core/events/events.js'
import { DECISION_FOLDS, expireDecisions } from '../../policy/decisions/index.js'

const NOW = new Date('2026-12-31T00:00:00.000Z')
const NETWATCH = 'netwatch'
const ENDED = 'merged'
const OPEN = 'working'
const ENDED_CARD = 11
const OTHER_ENDED_CARD = 12
const OPEN_CARD = 13
const UNKNOWN_CARD = 14
const STATES = new Map([[ENDED_CARD, ENDED], [OTHER_ENDED_CARD, ENDED], [OPEN_CARD, OPEN]])
const DECISION_ID = 7
const RELEASE = '0.53'

function expiryOf(text: string, cards: number[]): { expired: number[], cardsAsked: number[][] } {
  const row: InForceRow = { decisionId: DECISION_ID, text, cards, source: OWNER, until: null }
  const expired: number[] = []
  const cardsAsked: number[][] = []
  expireDecisions({
    inForce: () => [row],
    closedReleases: () => [],
    cardEnded: state => state === ENDED,
    cardStates: (cardIds) => {
      cardsAsked.push([...cardIds])
      return new Map([...STATES].filter(([cardId]) => cardIds.includes(cardId)))
    },
    expire: (_ts, decisionId) => {
      expired.push(decisionId)
      return true
    },
  }, NOW)
  return { expired, cardsAsked }
}

function eventOf(id: number, type: string, payload: Record<string, unknown>): StoredEvent {
  return { id, ts: NOW.toISOString(), type, card_id: null, pr: null, head: null, dedupe_key: `${type}:${id}`, payload: JSON.stringify(payload) }
}

function recordedEvent(id: number, fields: Record<string, unknown> = {}): StoredEvent {
  return eventOf(id, DECISION_RECORDED, { source: OWNER, decision_id: DECISION_ID, text: 'the rule holds', scope: [], ...fields })
}

function fold(event: StoredEvent, actor: string, earlier: StoredEvent[] = []): Pick<RecordedEntry, 'decisionId' | 'release'>[] {
  const inserted: Pick<RecordedEntry, 'decisionId' | 'release'>[] = []
  const decisions: Partial<DecisionRepository> = {
    netwatch: NETWATCH,
    actorOf: () => actor,
    holds: () => false,
    recordedByTheOwner: () => earlier,
    insert: ({ decisionId, release }) => inserted.push({ decisionId, release }),
    projectedBefore: () => true,
  }
  DECISION_FOLDS[event.type]!(decisions as DecisionRepository, event)
  return inserted
}

function expectAnEmptyReleaseIsRefused(): void {
  expect(() => fold(recordedEvent(2, { release: '' }), OWNER)).toThrow('release is not a plan id')
}

function expectANamedReleaseIsRecorded(): void {
  expect(fold(recordedEvent(2, { release: RELEASE }), OWNER)).toEqual([{ decisionId: DECISION_ID, release: RELEASE }])
}

function expectANumberRecordedEarlierIsRefused(): void {
  expect(() => fold(recordedEvent(2), OWNER, [recordedEvent(1)])).toThrow(`D-${DECISION_ID} is already recorded`)
}

function expectAnImportByAnotherActorIsRefused(): void {
  expect(() => fold(eventOf(2, DECISIONS_IMPORTED, { decisions: [] }), OWNER)).toThrow(`${DECISIONS_IMPORTED} is ${NETWATCH}'s, not ${OWNER}'s`)
}

it('M6e950434733e69f38ed9cd70c339494e28d99051a47279a31ab31f2421599795', () => {
  expect(expiryOf(`holds until #${OPEN_CARD} lands`, [ENDED_CARD]).expired).toEqual([])
})

it('M940623243d01604f2c51a51a1332d73c4eb846345a00ad1cc02d5f754abe030c', () => {
  expect(expiryOf(`holds until #${OTHER_ENDED_CARD} lands`, [ENDED_CARD]).expired).toEqual([DECISION_ID])
})

it('Ma37f41c465432765f7af961adb7fecb1dc16bd10e8d6236e6970fd9a367cd433', () => {
  expect(expiryOf(`holds until #${UNKNOWN_CARD} lands`, [ENDED_CARD]).expired).toEqual([DECISION_ID])
})

it('M99585a711a61459c427194d60526a842d41f5a078b68a263cd5a041e4d456202', () => {
  expect(expiryOf('the rule holds', [ENDED_CARD, OPEN_CARD]).expired).toEqual([])
})

it('M27b8205cf149f7e11a05bb6c8bc1462e012386f6611d9bbf86b7fb9f8391fc7b', () => {
  expect(expiryOf('the rule holds', [])).toEqual({ expired: [], cardsAsked: [] })
})

it('M443b0f75fe405b7f7e891115ba049565b49e200595dd5b9b97abf4ff17f901f8', expectAnEmptyReleaseIsRefused)

it('M4a9b210f6539e8a92b138c8f09c63ac867d770d23acc76d5d9bda9850005cc1e', expectAnEmptyReleaseIsRefused)

it('M60868527aeeb4a26457b2763a3ce862d6cc4c3b52873ec50d46128ede1110b68', expectANamedReleaseIsRecorded)

it('M6cd7118cfa465e9c6cd08bbe8d219c601cf3e129a6156cedbdda7da34ae84ff1', expectANamedReleaseIsRecorded)

it('Ma7a3253ab309a54b4471fa19c2eab39c5b713a52c007fd1e9525bdb17b1a8d0f', expectANamedReleaseIsRecorded)

it('Mcdf2db3447a54ae566483f5a8f2eeee8326628697c76727264139653351f1c9a', expectANamedReleaseIsRecorded)

it('Mc4f87f13df113564e31313cf39946215ce5ac9203b3e0130dab2f501a859df36', expectANumberRecordedEarlierIsRefused)

it('M19ea1a8ffb465171c00465c992ec4d5e6cf62bdf648b4b236b4f231fd3a280fc', expectANumberRecordedEarlierIsRefused)

it('Mc7bb0cb111811ba9a2b5baacea9e46ecb11efea86aad4ca68c72776aa73d7ae5', expectAnImportByAnotherActorIsRefused)

it('Mf8fac967ea0f03802c2051c545c2ebabecc25991ad24a4276c8eb0e0196add5d', expectAnImportByAnotherActorIsRefused)
