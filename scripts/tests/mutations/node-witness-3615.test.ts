/* eslint-disable test/prefer-lowercase-title -- card #3615 asks each title to be the id of its mutation */
import type { WitnessRepository, WitnessRow } from '../../core/repositories/witness-repository.js'
import { expect, it } from 'vitest'
import { CARD_ADMITTED, POLICY_DENIED, WITNESS_RECORDED } from '../../core/events/events.js'
import { witnessCandidates } from '../../nodes/witness/witness-candidates.js'
import { ABSORBED_CLOSE, WITNESS_REASON } from '../../policy/witness-denial.js'

type StoredEvent = ReturnType<WitnessRepository['events']>[number]

const TS = '2026-12-31T10:00:00.000Z'
const CARD = 3615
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

function expectAnAskOnNoPrOpensNothing(): void {
  expect(openedOver(ADMISSION, { ...ASK, pr: null })).toEqual([])
}

it('Mfa7ff8e017d3d49cf0a492a549dd0392446ac82a713fdd9abba70e7be3dc979f', () => {
  const deniedForAnotherReason = storedEvent({ id: AFTER_THE_ASK_ID, type: POLICY_DENIED, data: { command: 'merge', reason: 'review' } })
  expect(openedOver(ADMISSION, ASK, deniedForAnotherReason)).toEqual([CANDIDATE])
})

it('Macb86587b45237e23675c1b9573b9bafe3d13972d75cb19be16e76b0330ef0fc', () => {
  const askedAgain = storedEvent({ id: AFTER_THE_ASK_ID, type: POLICY_DENIED, pr: PR + 1, data: ASK_DATA })
  expect(openedOver(ADMISSION, ASK, askedAgain)).toEqual([{ ...CANDIDATE, pr: PR + 1 }])
})

it('M0f624da97aad13a1c1f9d799435e83f468be69c9a73f5331521bd7c0ba9fcf48', () => {
  expectAnAskOnNoPrOpensNothing()
})

it('M1c0e9077f75a15d90c16c2dbd6cf6dcd32b1d792a52da7379671e4cf68733944', () => {
  const anotherCommandNamingTheClose = { command: 'merge', reason: WITNESS_REASON, detail: ABSORBED_CLOSE }
  expect(openedOver(ADMISSION, storedEvent({ id: ASK_ID, type: POLICY_DENIED, data: anotherCommandNamingTheClose }))).toEqual([])
})

it('M1dbcc0e7f86d5f123da628704413da5b8b687509241d33f021cfff32e5dbdc4e', () => {
  expectAnAskOnNoPrOpensNothing()
})

it('M329a746a986d10639123002fe05abf2be609f02571261c8b11ed6f020a04f7c7', () => {
  expectTheAskOpensItsWitness()
})

it('M392df114c8d613a3fb1ee8a2e6c64f34a54d4560b6f6e0de0c76f86c83ac122c', () => {
  expectTheAskOpensItsWitness()
})

it('M456bcfe3db9f2b723650b46a96ec40ad047288f8792c08c01a1759da8af6d2d7', () => {
  expectAnAskOnNoPrOpensNothing()
})

it('M7145f9cc09890839d6cc5d8f240093d1fb9e97268b78cef7f7e4f7f807a16ad7', () => {
  expect(openedOver(ADMISSION, storedEvent({ id: ASK_ID, type: POLICY_DENIED, data: { ...ASK_DATA, base: BASE } }))).toEqual([])
})

it('M8d74a881244fae2cffaea012deed53b963d177eb38fd81cbf94d7e6943bed4cd', () => {
  expectTheAskOpensItsWitness()
})

it('M9d7f7d08147bb1fc26ffd187371d0cd97c4359eece7866bd3159f72d0595ecb4', () => {
  expectTheAskOpensItsWitness()
})

it('Md3fafba2170ad9c29318d482ce38c464e64c890c23dc75c34106d8e7d3a884ea', () => {
  expectTheAskOpensItsWitness()
})

it('Mf5b0174a22af4c80a0a8de2fb4912d98a60448837fec8dc2f48893f219715182', () => {
  expectTheAskOpensItsWitness()
})

it('M2a19a1f5695b50274f58dc12b01e3a3f8967b11b17dd43a5633a0c744bb28229', () => {
  const recorded = storedEvent({ id: AFTER_THE_ASK_ID, type: WITNESS_RECORDED, data: { verdict: 'green', base: BASE, cardBody: CARD_BODY } })
  expect(openedOver(ADMISSION, ASK, recorded)).toEqual([])
})

it('M460754dca44e918cd0260b2ea93f67b27de7e5a1f7fcb63e825458a3afb9a72c', () => {
  const deniedOnAWitnessSince = storedEvent({ id: AFTER_THE_ASK_ID, type: POLICY_DENIED, data: { command: 'merge', reason: WITNESS_REASON, base: BASE } })
  expect(openedOver(ADMISSION, ASK, deniedOnAWitnessSince)).toEqual([])
})
