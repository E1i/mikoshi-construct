/* eslint-disable test/prefer-lowercase-title -- card #3617 asks each title to be the id of its mutation */
import type { WitnessRepository, WitnessRow } from '../../core/repositories/witness-repository.js'
import { expect, it } from 'vitest'
import { CARD_ADMITTED, POLICY_DENIED, WITNESS_RECORDED } from '../../core/events/events.js'
import { witnessCandidates } from '../../nodes/witness/witness-candidates.js'
import { ABSORBED_CLOSE, WITNESS_REASON } from '../../policy/witness-denial.js'

type StoredEvent = ReturnType<WitnessRepository['events']>[number]

const TS = '2026-12-31T10:00:00.000Z'
const CARD = 3617
const PR = 70
const HEAD = 'b'.repeat(40)
const BASE = 'c'.repeat(40)
const CARD_BODY = 'd'.repeat(12)
const ADMISSION_ID = 1
const ASK_ID = 5
const AFTER_THE_ASK_ID = 9
const CARD_TEXT = 'Witnesses:\n- W1: `pnpm test` · acceptance'
const ASK_DATA = { command: ABSORBED_CLOSE, reason: WITNESS_REASON }
const CANDIDATE = { pr: PR, card_id: CARD, head: HEAD, card_body: CARD_BODY }

function storedEvent(event: Partial<StoredEvent> & Pick<StoredEvent, 'id' | 'type' | 'data'>): StoredEvent {
  return { ts: TS, card_id: CARD, pr: PR, head: HEAD, dedupe_key: '', payload: JSON.stringify(event.data), actor: null, legacy: false, ...event }
}

const ADMISSION = storedEvent({ id: ADMISSION_ID, type: CARD_ADMITTED, pr: null, head: null, data: { bodySha: CARD_BODY, text: CARD_TEXT } })
const ASK = storedEvent({ id: ASK_ID, type: POLICY_DENIED, data: ASK_DATA })

function matchesAsSqlDoes<Value>(asked: Value | null | undefined, stored: Value | null): boolean {
  return asked === undefined || (asked !== null && asked === stored)
}

function repositoryHolding(stored: StoredEvent[], opened: (rows: WitnessRow[]) => void): WitnessRepository {
  return {
    candidatesOnNoRecord: () => [],
    candidatesOnADeniedBase: () => [],
    candidatesOnMain: () => [],
    openWitnesses: (_ts, rows) => {
      opened(rows)
      return []
    },
    allTasks: () => [],
    events: ({ types, card, head, mentions, newestFirst }) => stored
      .filter(event => types?.includes(event.type) ?? true)
      .filter(event => matchesAsSqlDoes(card, event.card_id) && matchesAsSqlDoes(head, event.head))
      .filter(event => event.payload.includes(mentions ?? ''))
      .sort((a, b) => newestFirst === true ? b.id - a.id : a.id - b.id),
    anOpenPrOnTheHead: () => false,
  }
}

function openedOver(...stored: StoredEvent[]): WitnessRow[] {
  const opened: WitnessRow[] = []
  witnessCandidates(repositoryHolding(stored, rows => opened.push(...rows)), TS, () => true)
  return opened
}

function expectTheAskOpensItsWitness(): void {
  expect(openedOver(ADMISSION, ASK)).toEqual([CANDIDATE])
}

it('M479c1c1a9005f31c99c89c1fa1d5607aa37f566aad00c9cd2001c6cfdd692baa', () => {
  expectTheAskOpensItsWitness()
})

it('M7d7bada413d5a1f30448655f0578a6a6e2dad21a9d40137997e7a4bbf9ad4938', () => {
  expectTheAskOpensItsWitness()
})

it('M8aad392b5b934d4289f444f5844878e20e411ca835d2a5fc19b5240a4245bf22', () => {
  expectTheAskOpensItsWitness()
})

it('M9cbe5d9630a9aea4e3be8b7f91fc15f0327757892282cb09ced910979506f0c9', () => {
  const recorded = storedEvent({ id: AFTER_THE_ASK_ID, type: WITNESS_RECORDED, data: { verdict: 'green', base: BASE, cardBody: CARD_BODY } })
  expect(openedOver(ADMISSION, ASK, recorded)).toEqual([])
})

it('Mce86ae0a1f8f3d73099a81768f5fdc5a40db0093de531b4054352146bf8b3890', () => {
  expectTheAskOpensItsWitness()
})
