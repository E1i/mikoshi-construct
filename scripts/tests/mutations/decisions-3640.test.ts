/* eslint-disable test/prefer-lowercase-title -- card #3640 asks each title to be the id of its mutation */
import type { DecisionEnd, DecisionRepository, InForceRow } from '../../core/decisions/decision-tables.js'
import type { StoredEvent } from '../../core/events/stored-event.js'
import { expect, it } from 'vitest'
import { OWNER } from '../../core/decisions/inbox.js'
import { DECISION_EXPIRED, DECISIONS_IMPORTED } from '../../core/events/events.js'
import { DECISION_FOLDS, DROPPED_BY_THE_OWNER, expireDecisions, recordedNumbers } from '../../policy/decisions/index.js'

const NOW = new Date('2026-12-31T00:00:00.000Z')
const NETWATCH = 'netwatch'
const DECISION_ID = 7
const OTHER_DECISION_ID = 8
const RETIRED_DECISION_ID = 9
const RULE = 'the rule holds'
const CLOSED_RELEASE = '0.53'
const OPEN_RELEASE = '0.54'

interface Expiry {
  expired: [number, DecisionEnd][]
  releaseReads: number
}

function inForceRow(fields: Partial<InForceRow> = {}): InForceRow {
  return { decisionId: DECISION_ID, text: RULE, cards: [], source: OWNER, until: null, ...fields }
}

function expiryOf(...rows: InForceRow[]): Expiry {
  const expiry: Expiry = { expired: [], releaseReads: 0 }
  expireDecisions({
    inForce: () => rows,
    closedReleases: () => {
      expiry.releaseReads += 1
      return [CLOSED_RELEASE]
    },
    cardEnded: () => false,
    cardStates: () => new Map(),
    expire: (_ts, decisionId, end) => {
      expiry.expired.push([decisionId, end])
      return true
    },
  }, NOW)
  return expiry
}

function fold(type: string, payload: Record<string, unknown>, actor: string, inForce: InForceRow[] = []): { put: number[], removed: number[] } {
  const put: number[] = []
  const removed: number[] = []
  const decisions: Partial<DecisionRepository> = {
    netwatch: NETWATCH,
    actorOf: () => actor,
    projectedBefore: () => false,
    inForce: () => inForce,
    recordedByTheOwner: () => [],
    expiredNumbers: () => [RETIRED_DECISION_ID],
    putInForce: ({ decisionId }) => put.push(decisionId),
    remove: decisionId => removed.push(decisionId),
  }
  const event: StoredEvent = { id: 2, ts: NOW.toISOString(), type, card_id: null, pr: null, head: null, dedupe_key: `${type}:2`, payload: JSON.stringify(payload) }
  DECISION_FOLDS[type]!(decisions as DecisionRepository, event)
  return { put, removed }
}

function expectAnImportPutsOnlyNewDecisionsInForce(): void {
  const decisions = [DECISION_ID, OTHER_DECISION_ID, RETIRED_DECISION_ID].map(id => ({ decision_id: id, text: RULE, scope: [] }))
  expect(fold(DECISIONS_IMPORTED, { decisions }, NETWATCH, [inForceRow()])).toEqual({ put: [OTHER_DECISION_ID], removed: [] })
}

function expectAnExpiryByAnotherActorIsRefused(): void {
  expect(() => fold(DECISION_EXPIRED, { decision_id: DECISION_ID, reason: 'until' }, OWNER)).toThrow(`${DECISION_EXPIRED} is ${NETWATCH}'s, not ${OWNER}'s`)
}

function expectADecisionOfAClosedReleaseExpires(): void {
  expect(expiryOf(inForceRow({ release: CLOSED_RELEASE })).expired).toEqual([[DECISION_ID, 'release']])
}

it('M4ad649384d959f35ea1c2b8e3e1d16ac36a274040024d1596888840feb75670b', expectAnImportPutsOnlyNewDecisionsInForce)

it('M75709d706effa3aa5cbbb713c12034ec108011b3632e1803ab4d9e0d697ada04', expectAnImportPutsOnlyNewDecisionsInForce)

it('M0ee0412d0744975741b0368c033b2ce79c57a49b774bfcafdb166c21b857bb50', () => {
  expect(fold(DECISION_EXPIRED, { decision_id: DECISION_ID, reason: DROPPED_BY_THE_OWNER }, OWNER)).toEqual({ put: [], removed: [DECISION_ID] })
})

it('M3c54b3ca50c92aac9ad65cec5a55c950a2201c9b7f62e16e02f345d734e17aee', expectAnExpiryByAnotherActorIsRefused)

it('M0e4d38d369e43cc899130f54defeae64a74206290b3a980817c0dba0f8deb6fe', expectAnExpiryByAnotherActorIsRefused)

it('M72a75e238c323d7bc15357c9c6a057270fc8a27e2f134524b65558eedadaf486', () => {
  expect(expiryOf(inForceRow({ until: '2026-12-30T00:00:00Z' })).expired).toEqual([[DECISION_ID, 'until']])
})

it('M76e708fcd669b6f64ff8765abab0e9e464eb12d404697edad8f1b25519a9168a', () => {
  expect(expiryOf(inForceRow({ until: NOW.toISOString() })).expired).toEqual([[DECISION_ID, 'until']])
})

it('M618325a8cfff79c8b15f365eac9574c9dd3c30974a85b8840ce6d7ffdabca478', expectADecisionOfAClosedReleaseExpires)

it('M7e5249bbec36e10e1de8532ad769a2d48a253e7f0859a92260743c1efcaf9df0', () => {
  expect(expiryOf(inForceRow())).toEqual({ expired: [], releaseReads: 0 })
})

it('M7f115a1d6decf7885986077209f261fdebaa129ba87d62a4cfa5035628c5bcbe', expectADecisionOfAClosedReleaseExpires)

it('M88a6e340f9103245005b23fe88d9f95100d723820bd9c9b4123c2681562f1e60', () => {
  expect(expiryOf(inForceRow({ release: CLOSED_RELEASE }), inForceRow({ decisionId: OTHER_DECISION_ID })).expired).toEqual([[DECISION_ID, 'release']])
})

it('M197b509095499cf24f1e7941253b3c12ba6ef8e668d8210fcdf737f3d3f5069b', expectADecisionOfAClosedReleaseExpires)

it('M2a9cc51eaf491741a8eb9ca2a29745391050a0828be1b0aa3b2d0f7b97ff5e58', expectADecisionOfAClosedReleaseExpires)

it('Mfb0f1a138d06b756d5ed697458152833ed8f0ac97b8770e0f0bbe606e30950c8', () => {
  expect(expiryOf(inForceRow({ release: OPEN_RELEASE })).expired).toEqual([])
})

it('M11ae15f9d00f23e645852e060fac81d8ea3e1bc16b046a9ea51247f3b3df168e', () => {
  expect(recordedNumbers({ numbers: () => [DECISION_ID], recordedByTheOwner: () => [], importedNumbers: () => [OTHER_DECISION_ID, 0, 1.5] })).toEqual([DECISION_ID, OTHER_DECISION_ID])
})
