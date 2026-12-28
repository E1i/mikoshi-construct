import type { CardBusEvent } from '../../core/card/card-reads.js'
import type { InboxBus, InboxPrReadings } from '../../core/decisions/inbox.js'
import type { BusEvent } from './bus-fake.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { blocksJsonOfLine } from '../../../src/card/grammar.js'
import { registerCardFunctions } from '../../core/card/card-functions.js'
import { CARD_BLOCKS, ownerInboxOn, ownerQuestionAnsweredOn, runInboxOn } from '../../core/decisions/inbox.js'
import { Rejection } from '../../core/events/stored-event.js'
import { ofCard as pullsOfCard } from '../../core/pr/pr-readings.js'
import { busOnFakeStore, composeBusOnFakeStore, windowRequestBusOnFakeStore } from './bus-fake.js'
import { BUS_CONTRACT, projectionsOnTheFake as busProjections, cardBusOnTheFake as cardBusOfTheBus, LAUNCH_BUS, ownerInbox, runInbox } from './merge-bench.js'

const { lastEventId } = BUS_CONTRACT
const { openOwnerStopOf } = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOfTheBus, launch: LAUNCH_BUS })
const { appendEvent, openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const INBOX_PR_READINGS: InboxPrReadings = { mergedAt: (db, cardId) => pullsOfCard(db, cardId).filter(row => row.state === 'merged').map(row => row.event_id) }
const composeBus = composeBusOnFakeStore({
  cardFunctions: db => registerCardFunctions(db, CARD_BLOCKS, blocksJsonOfLine),
  questionAnswered: (db, stop) => ownerQuestionAnsweredOn(cardBusOfTheBus(db), stop, cardId => INBOX_PR_READINGS.mergedAt(db, cardId)),
})

const HEAD = '0123456789abcdef0123456789abcdef01234567'
const TS = '2026-10-10T08:00:00.000Z'
const roots: string[] = []
let sequence = 0

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function ownerQuestionAnsweredAt(db: DatabaseSync, stopId: number, prs: InboxPrReadings): boolean {
  return ownerQuestionAnsweredOn(cardBusOfTheBus(db), stopId, cardId => prs.mergedAt(db, cardId))
}

function newBus(): DatabaseSync {
  const root = mkdtempSync(path.join(tmpdir(), 'bus-inbox-'))
  roots.push(root)
  return composeBus(openBus(path.join(root, 'bus.db')))
}

function event(type: string, fields: Partial<BusEvent>): BusEvent {
  sequence += 1
  return { ts: TS, type, actor: 'policy', cardId: null, pr: null, head: null, dedupeKey: `${type}:test-${sequence}`, payload: {}, legacy: false, ...fields }
}

function denied(cardId: number, pr: number, denial: Record<string, string>): BusEvent {
  return event('policy.denied', { cardId, pr, head: HEAD, payload: { command: 'merge', ...denial } })
}

function stopped(cardId: number, reason: string): BusEvent {
  return event('card.stopped', { actor: 'worker:answer:s1', cardId, payload: { reason, detail: `which way for #${cardId}` } })
}

function answered(scope: number[], actor = 'owner', source = 'owner'): BusEvent {
  return event('decision.recorded', { actor, payload: { decision_id: sequence + 1, text: 'the answer', scope, source } })
}

function inbox(...events: BusEvent[]): string[] {
  const db = newBus()
  for (const each of events)
    appendEvent(db, each)
  reduce(db, 'pending', busProjections())
  const out: string[] = []
  expect(runInbox(db, line => out.push(line))).toBe(0)
  const onThePort: string[] = []
  expect(runInboxOn(cardBusOfTheBus(db), cardId => INBOX_PR_READINGS.mergedAt(db, cardId), line => onThePort.push(line))).toBe(0)
  expect(onThePort).toEqual(out)
  return out
}

describe('pnpm bus:inbox, the owner inbox', () => {
  it('bus:inbox lists authority denials and open owner questions and leaves out technical denials and fault stops', () => {
    expect(inbox(
      denied(1001, 901, { kind: 'authority', rule: 'version_pr', detail: 'a version pull request' }),
      denied(1002, 902, { kind: 'technical', reason: 'stale_head', detail: 'the head moved' }),
      stopped(807, 'question.owner'),
      stopped(808, 'fault'),
      stopped(809, 'question.agent'),
      denied(1003, 903, { kind: 'authority', rule: 'security_invariants', detail: 'changes a security-invariants path' }),
      denied(1004, 904, { kind: 'authority', rule: 'owner_by_risk', detail: 'R1' }),
      denied(1005, 905, { kind: 'authority', rule: 'reserved', detail: '#1005 reserved' }),
    )).toEqual([
      '[bus:inbox] policy.denied authority version_pr · card #1001 · PR #901 · merge · a version pull request',
      '[bus:inbox] card.stopped question.owner · card #807 · which way for #807',
      '[bus:inbox] policy.denied authority security_invariants · card #1003 · PR #903 · merge · changes a security-invariants path',
      '[bus:inbox] policy.denied authority owner_by_risk · card #1004 · PR #904 · merge · R1',
      '[bus:inbox] policy.denied authority reserved · card #1005 · PR #905 · merge · #1005 reserved',
    ])
    expect(inbox(denied(1002, 902, { kind: 'technical', reason: 'stale_head' }), stopped(808, 'fault'))).toEqual(['[bus:inbox] the owner inbox is empty'])
  })

  it('an owner question answered by a decision leaves the inbox', () => {
    const question = '[bus:inbox] card.stopped question.owner · card #807 · which way for #807'
    expect(inbox(stopped(807, 'question.owner'), answered([807], 'policy'), answered([808]))).toEqual([question])
    expect(inbox(answered([807]), stopped(807, 'question.owner'))).toEqual([question])
    expect(inbox(stopped(807, 'question.owner'), answered([806, 807]))).toEqual(['[bus:inbox] the owner inbox is empty'])
  })

  it('an owner question leaves the inbox only for a decision recorded after it, whatever the other cards in its scope', () => {
    expect(inbox(stopped(807, 'question.owner'), stopped(808, 'question.owner'), answered([807, 809]))).toEqual(['[bus:inbox] card.stopped question.owner · card #808 · which way for #808'])
    expect(inbox(answered([807]), stopped(807, 'question.owner'), answered([807]))).toEqual(['[bus:inbox] the owner inbox is empty'])
  })

  it('an owner question stays in the inbox when the reducer rejects its answer', () => {
    expect(inbox(stopped(807, 'question.owner'), answered([807], 'owner', 'agent'))).toEqual(['[bus:inbox] card.stopped question.owner · card #807 · which way for #807'])
  })
})

describe('an owner question is answered by values, on a bus the composition opened', () => {
  const CARD = 2124
  const BLOCKER = 2123

  function openStopOf(db: DatabaseSync): number | null {
    return openOwnerStopOf(db, CARD)?.id ?? null
  }

  function appended(db: DatabaseSync, each: BusEvent): number {
    appendEvent(db, each)
    return lastEventId(db)
  }

  it('a question stays open until the window lifts its stop', () => {
    const db = newBus()
    const stop = appended(db, stopped(CARD, 'question.owner'))
    expect(ownerQuestionAnsweredAt(db, stop, INBOX_PR_READINGS)).toBe(false)
    expect(openStopOf(db)).toBe(stop)
    expect(ownerInbox(db).map(line => line.id)).toEqual([stop])
    expect(ownerInboxOn(cardBusOfTheBus(db), () => []).map(line => line.id)).toEqual([stop])
    appended(db, event('shard.decided', { cardId: CARD, payload: { stop } }))
    expect(ownerQuestionAnsweredAt(db, stop, INBOX_PR_READINGS)).toBe(true)
    expect(openStopOf(db)).toBeNull()
    expect(ownerInbox(db)).toEqual([])
    expect(ownerInboxOn(cardBusOfTheBus(db), () => [])).toEqual([])
  })

  it('a question waits on its blocker until the blocker merges after the stop, read from the injected pull requests', () => {
    const db = newBus()
    appended(db, event('card.admitted', { cardId: BLOCKER, payload: { card: { blocks: [CARD] }, text: `#${BLOCKER} x · blocks #${CARD}` } }))
    const stop = appended(db, stopped(CARD, 'question.owner'))
    expect(ownerQuestionAnsweredAt(db, stop, { mergedAt: () => [] })).toBe(false)
    expect(ownerQuestionAnsweredAt(db, stop, { mergedAt: () => [stop - 1] })).toBe(false)
    expect(ownerQuestionAnsweredAt(db, stop, { mergedAt: (_db, cardId) => cardId === BLOCKER ? [stop + 1] : [] })).toBe(true)
  })

  it('a stop asking to widen the touches is answered by a body admitted after it, never by the one admitted before', () => {
    const stop = 500
    const stopRow: CardBusEvent = { id: stop, ts: TS, type: 'card.stopped', actor: 'worker:answer:s1', card_id: CARD, pr: null, head: null, dedupe_key: 'card.stopped:widen', payload: '{}', legacy: false, data: { reason: 'question.owner', widen: ['scripts/a.ts'] } }
    const portWith = (admission: number): InboxBus => ({
      events: query => query.ids?.includes(stop) === true ? [stopRow] : [],
      admittedBodyOf: () => ({ admission_event_id: admission, touches: ['scripts/a.ts'], creates: [] }),
      waitClosedBefore: () => false,
      decidedOnTheCardAfter: () => false,
      blocksOfCardLine: () => null,
    })
    expect(ownerQuestionAnsweredOn(portWith(stop - 1), stop, () => [])).toBe(false)
    expect(ownerQuestionAnsweredOn(portWith(stop), stop, () => [])).toBe(false)
    expect(ownerQuestionAnsweredOn(portWith(stop + 1), stop, () => [])).toBe(true)
  })

  it('a stop that is no event is not answered', () => {
    expect(ownerQuestionAnsweredAt(newBus(), 99_999, INBOX_PR_READINGS)).toBe(false)
  })
})
