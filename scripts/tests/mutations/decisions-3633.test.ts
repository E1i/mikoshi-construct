/* eslint-disable test/prefer-lowercase-title -- card #3633 asks each title to be the id of its mutation */
import type { CardBusEvent } from '../../core/card/card-reads.js'
import type { InboxBus } from '../../core/decisions/inbox.js'
import type { Answer } from '../../core/ports/question.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { GENERAL_DECISION_TARGET, STANDING_FLAG } from '../../core/command-registry/consumer-commands.js'
import { ANSWER_SOURCE, ownerQuestionAnsweredOn } from '../../core/decisions/inbox.js'
import { decisionsInForceOn } from '../../core/decisions/rule-reads.js'
import { CARD_STOPPED, OWNER_WAIT_CLOSED, OWNER_WAIT_OPENED, QUESTION_OWNER, SHARD_DECIDED, WINDOW_REQUEST } from '../../core/events/events.js'
import { ownerWordsOf, runOwnerAnswer } from '../../owner/answer-process.js'
import { OWNER_SOURCE } from '../../policy/decisions/decisions.js'

const [CARD, PR, OTHER_PR] = [3633, 900, 901]
const [STOP, OTHER_STOP, OPENED_AT, REQUESTED_AT, CLOSED_AT] = [10, 11, 12, 13, 14]
const WAIT = 'Q7'
const OWNER_ANSWER: Answer = { contract: 1, question: `no-question-stored-${WAIT}`, option: 1, by: 'owner', comment: null }
const TS = '2026-12-31T00:00:00.000Z'

let db: DatabaseSync
let channel: string

beforeEach(() => {
  db = new DatabaseSync(':memory:')
  channel = mkdtempSync(path.join(tmpdir(), 'decisions-3633-'))
})

afterEach(() => {
  db.close()
  rmSync(channel, { recursive: true, force: true })
})

function journalLine(id: number, type: string, data: Record<string, unknown>, pr: number | null = null): CardBusEvent {
  return { id, ts: TS, type, actor: null, card_id: CARD, pr, head: null, dedupe_key: `${type}:${id}`, payload: JSON.stringify(data), legacy: false, data }
}

function answeredWith(...lines: readonly CardBusEvent[]): boolean {
  const journal = [journalLine(STOP, CARD_STOPPED, { reason: QUESTION_OWNER }, PR), ...lines]
  const bus: InboxBus = {
    events: ({ types, ids, card, keys, since }) => journal.filter(event => (types?.includes(event.type) ?? true) && (ids?.includes(event.id) ?? true) && (keys?.includes(event.dedupe_key) ?? true) && (card === undefined || event.card_id === card) && (since === undefined || event.id > since)),
    admittedBodyOf: () => null,
    waitClosedBefore: () => false,
    decidedOnTheCardAfter: () => false,
    blocksOfCardLine: () => null,
  }
  return ownerQuestionAnsweredOn(bus, STOP, () => [])
}

function answeredByAWait({ pr = PR, from = ANSWER_SOURCE }: { pr?: number, from?: string }): boolean {
  return answeredWith(
    journalLine(OPENED_AT, OWNER_WAIT_OPENED, { id: WAIT, need: 'decision', command: 'pnpm owner:answer', pr }),
    journalLine(REQUESTED_AT, WINDOW_REQUEST, { from, answer: OWNER_ANSWER }),
    journalLine(CLOSED_AT, OWNER_WAIT_CLOSED, { id: WAIT, request: REQUESTED_AT }),
  )
}

function decisionWritten(...said: readonly string[]): Record<string, unknown> | null {
  const requests: Record<string, unknown>[] = []
  runOwnerAnswer([GENERAL_DECISION_TARGET, ...said], {
    answers: { openWaitOf: () => null, openWaitsOfCard: () => [] },
    toWindow: (_ts, _session, request) => requests.push(request),
    optionSaid: () => ({ refused: [] }),
  }, channel, new Date(TS), () => {})
  return requests[0] ?? null
}

function expectTheCardNumberAloneIsTheWords(): void {
  expect(decisionWritten(STANDING_FLAG, `#${CARD}`)).toMatchObject({ text: `${OWNER_SOURCE} #${CARD}`, cards: [] })
}

function expectABoundDecisionLeavesItsCardOutOfTheWords(): void {
  expect(decisionWritten(`#${CARD}`, 'keep', 'it')).toMatchObject({ text: `${OWNER_SOURCE} keep it`, cards: [`#${CARD}`] })
}

function expectAGeneralDecisionKeepsItsFirstWord(): void {
  expect(decisionWritten(STANDING_FLAG, 'keep', 'it')).toMatchObject({ text: `${OWNER_SOURCE} keep it`, cards: [] })
}

function expectOneReaderPerConnection(): void {
  const first = decisionsInForceOn(db)
  expect(first).toEqual({ inForce: expect.any(Function) })
  expect(decisionsInForceOn(db)).toBe(first)
}

it('M61f4dbf519fe2dd026f9ebb3c7533ae4562e29ad1c796cb6fbbabfdfcf86a594', () => {
  expect(answeredWith(journalLine(CLOSED_AT, SHARD_DECIDED, { stop: STOP }))).toBe(true)
  expect(answeredWith(journalLine(CLOSED_AT, SHARD_DECIDED, { stop: OTHER_STOP }))).toBe(false)
})

it('M30070aaf0149582ee482791e02aae2663b96d06ef46c9e8e67962ce8440750f6', () => {
  expect(answeredByAWait({ pr: PR })).toBe(true)
  expect(answeredByAWait({ pr: OTHER_PR })).toBe(false)
})

it('Mad5c74ce4b004bc4ee0b184e40ebf158492a441d6135e747faf419472f323a52', () => {
  expect(answeredByAWait({ from: ANSWER_SOURCE })).toBe(true)
  expect(answeredByAWait({ from: 'window' })).toBe(false)
})

it('M9c0666b214fb8e5f7d8c6958ab6b74e969ee5f8f0d3f0f90259a2bbc00025cfe', expectOneReaderPerConnection)

it('Md08fe1b50680d98e0aef6737dbcd5785c3936467e35604dbc1be977b7e313072', expectOneReaderPerConnection)

it('Mec48cc6008e3669f571c27180bf9dac5f62e8fca8f05bae87ecdb4441d582206', expectOneReaderPerConnection)

it('Mee62cafef0bb58077506b3723cd254d0921257d747b39fd91e92bb128f9b46d9', expectOneReaderPerConnection)

it('M06c83c48a1d9973598316e47cfe430328782fbe8c13b49a9224c75c99f71e6b6', () => {
  expect(ownerWordsOf(['«keep', '“the”', 'lock» '])).toBe('keep “the” lock')
})

it('M9e51eeca1b79751bfe92389ac845d54d072aedf13c353666538c27f11b39745b', expectABoundDecisionLeavesItsCardOutOfTheWords)

it('Mac3089c2c6f8e6099f4406b42a22b6e5cb98e4ef11aed8ac6a9dfc63ae0c5118', expectTheCardNumberAloneIsTheWords)

it('Mdc8b7788e8e8250293c226611c8301cadaffb8c155cb3799fd22feebb90bbbc8', expectTheCardNumberAloneIsTheWords)

it('M04677ed921b4d883cf7bcc2ec1d74c8d2101c86188337eaa885fb415dd0d991e', expectABoundDecisionLeavesItsCardOutOfTheWords)

it('M22921df524afded2ca4758138c7edcd1c2ef4b9f3e2c5f8220693042752847a7', expectAGeneralDecisionKeepsItsFirstWord)

it('M6850fbc1fb471617a6f6151ec31df147b42397f40a6c84175c5e2746c9abd027', expectAGeneralDecisionKeepsItsFirstWord)

it('Mb645e2efbd86ab34e5b99f02bf493e39025b13a0b7f4edf8344d1790da59641d', expectABoundDecisionLeavesItsCardOutOfTheWords)
