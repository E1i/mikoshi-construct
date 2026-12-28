import type { WaitLift } from '../../core/events/stored-event.js'
import type { WaitLiftParts } from '../../supervisor/wait-lifts.js'
import type { FakeTick, FakeWaitLiftProduct } from '../bus/bus-fake.js'
import type { Clock } from '../bus/github-fake.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { pathsOutsideTheBody } from '../../core/card/card-bodies.js'
import { BOARD_ALARM, BOARD_ALARM_CLEARED, CARD_ADMITTED, CARD_DROPPED, CARD_STARTED, CARD_STOPPED, CARD_WAITING, MERGE_DONE, OPEN_QUESTION, OWNER_WAIT_CLOSED, OWNER_WAIT_OPENED, PR_CLOSED, PR_OBSERVED, QUESTION_AGENT, REJECTED, REVIEW_RECORDED, UPDATE_DONE, WITNESS_DOWNGRADE, WITNESS_RECORDED } from '../../core/events/events.js'
import { isWaitLift, Rejection } from '../../core/events/stored-event.js'
import { cardsNobodyHoldsOn } from '../../core/pr/cards-nobody-holds.js'
import { mergedCards } from '../../core/pr/pr-readings.js'
import { roundRepositoryOf } from '../../core/repositories/round-repository.js'
import { faultedAnswerLift, isFaultedAnswerWaitText } from '../../nodes/answer/answer-executor.js'
import { relaunchesOnItsAnswer } from '../../nodes/answer/answered-stop-route.js'
import { EMPTY_ROUND_LIFTS, isEmptyRoundWaitText } from '../../nodes/answer/duties/source.js'
import { launchGenerationOf } from '../../nodes/launch/card-lives.js'
import { DEPENDENCY_DROPPED } from '../../nodes/launch/dependency-alarms.js'
import { IDLE_SLOT } from '../../nodes/launch/lane-assign.js'
import { FOREIGN_DIVERGENCE } from '../../nodes/review/divergence-alarm.js'
import { GROWTH_LIFTS } from '../../nodes/update/update-executor.js'
import { cardDecisionCommand } from '../../policy/shards.js'
import { ALARMS_CLEARED_BY_THEIR_WRITER, DEPENDENCY_DROPPED_ALARM, IDLE_SLOT_ALARM, OWNER_WORD_UNREAD_ALARM } from '../../supervisor/alarm-clears.js'
import { DEAD_END_ACTOR, DEAD_END_LIFTS, DeadEnds, UNMEASURED_ROUND_MINUTES } from '../../supervisor/dead-ends.js'
import { reviewCandidates } from '../../supervisor/derive-queues.js'
import { liftOfAWaitOpenedBeforeLifts, taskAfterALiftedStop, WAIT_LIFT_ACTOR, WaitLifts } from '../../supervisor/wait-lifts.js'
import { answerCandidatesOf } from '../bus/answer-detection.js'
import { busOnFakeStore, deadEndEventsOnFakeStore, decisionEventReadsOnFakeStore, openOwnerWaitOnFakeStore, orderAndShardTermTicksOnFakeStore, waitLiftPartsOnFakeStore } from '../bus/bus-fake.js'
import { recordDecision } from '../bus/decisions-on.js'
import { sha } from '../bus/github-fake.js'
import { benchOrderTick, projectionsOnTheFake as busProjections, cardBusOnTheFake, LAUNCH_BUS, liveBench } from '../bus/merge-bench.js'
import { candidatesOnTheFake } from '../bus/merge-detection.js'
import { decisionsInForceAt } from '../bus/rules-on.js'

const { appendEvent, liftHeldAtOpen, openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const openOwnerWait = openOwnerWaitOnFakeStore(Rejection)
const DECISION_EVENT_READS = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)
const DEAD_END_PRODUCT = { roundsOf: roundRepositoryOf, cardsOf: cardBusOnTheFake, holdsOf: cardBusOnTheFake, mergedCards, decisionsAt: decisionsInForceAt, openOwnerWait: openOwnerWaitOnFakeStore(Rejection), nobodyHolds: (db: DatabaseSync, heldElsewhere: readonly string[], ignoredActor: string) => cardsNobodyHoldsOn(cardBusOnTheFake(db), heldElsewhere, ignoredActor) }
const WALL_CLOCK = { now: () => new Date() } as Clock
const COMPOSITION = path.resolve(import.meta.dirname, '../../supervisor/composition.ts')

const UNLIFTED_WAIT_ROWS: WaitLiftParts['unliftedWaitRows'] = [
  { recognises: wait => isEmptyRoundWaitText(wait.text, wait.card), lift: { on: EMPTY_ROUND_LIFTS } },
  { recognises: wait => isFaultedAnswerWaitText(wait.text), lift: faultedAnswerLift(null) },
]

const LIFTS: FakeWaitLiftProduct = { cardsOf: cardBusOnTheFake, holdsOf: cardBusOnTheFake, mergedCards, decisionsAt: decisionsInForceAt, pathsOutsideTheBody, launchGenerationOf: (db, card) => launchGenerationOf(LAUNCH_BUS.launches(db), card), unliftedWaitRows: UNLIFTED_WAIT_ROWS }

function supervisorTicks(db: DatabaseSync): FakeTick {
  return orderAndShardTermTicksOnFakeStore(Rejection, db, { order: benchOrderTick(db, WALL_CLOCK), sweep: WaitLifts, product: LIFTS })
}
const OPENED_AT = '2026-11-26T08:00:00.000Z'
const NOW = new Date(Date.parse(OPENED_AT) + (UNMEASURED_ROUND_MINUTES + 5) * 60_000)
const CARD = 2309
const PR = 1960
const DEPENDENCY = 2290
const HEAD = 'a'.repeat(40)
const NEW_HEAD = 'b'.repeat(40)

const buses: DatabaseSync[] = []
let sequence = 0

afterEach(() => {
  for (const db of buses.splice(0))
    db.close()
})

function bus(): DatabaseSync {
  const db = openBus(':memory:')
  buses.push(db)
  return db
}

function put(db: DatabaseSync, type: string, fields: { card?: number, pr?: number, head?: string, payload?: Record<string, unknown> }): void {
  sequence += 1
  appendEvent(db, { ts: OPENED_AT, type, actor: 'netwatch', cardId: fields.card ?? null, pr: fields.pr ?? null, head: fields.head ?? null, dedupeKey: `fixture:${type}:${sequence}`, payload: fields.payload ?? {}, legacy: false })
}

function observed(db: DatabaseSync, head: string): void {
  put(db, PR_OBSERVED, { card: CARD, pr: PR, head, payload: { head, base: 'main', ci: 'green', mergeable: 'clean', auto_merge: false, draft: false } })
}

function witnessed(db: DatabaseSync, head: string, verdict: 'green' | 'red'): void {
  put(db, WITNESS_RECORDED, { card: CARD, pr: PR, head, payload: { head, verdict, detail: 'W1' } })
}

function reviewed(db: DatabaseSync, head: string, verdict: 'pass' | 'changes'): void {
  put(db, REVIEW_RECORDED, { card: CARD, pr: PR, head, payload: { head, verdict, findings: [] } })
}

function admitted(db: DatabaseSync, source: string | null, depends: readonly number[] = []): void {
  put(db, CARD_ADMITTED, { card: CARD, payload: { card: `#${CARD}`, lane: 'lane-1', text: `card: #${CARD}`, depends, ...(source === null ? {} : { source }) } })
}

function opened(db: DatabaseSync, lift: WaitLift, text = `card #${CARD} waits for the owner`): string {
  const id = openOwnerWait(db, OPENED_AT, 'worker:answer:worker-1', { need: 'decision', text, card: CARD, pr: PR, lift })
  reduce(db, 'pending', busProjections())
  return id
}

function swept(db: DatabaseSync): string[] {
  const lines = new WaitLifts(() => NOW, waitLiftPartsOnFakeStore(Rejection, db, () => NOW, LIFTS)).step()
  reduce(db, 'pending', busProjections())
  return lines
}

function stillOpen(db: DatabaseSync, id: string): boolean {
  return cardBusOnTheFake(db).openOwnerWaits().some(wait => wait.id === id)
}

function reducedAnswerOf(db: DatabaseSync, id: string): unknown {
  return { ...db.prepare('SELECT state, answer FROM owner_waits WHERE id = ?').get(id) as object }
}

function closesOf(db: DatabaseSync, id: string): string[] {
  return (db.prepare(`SELECT json_extract(payload, '$.answer') AS answer FROM events WHERE type = '${OWNER_WAIT_CLOSED}' AND json_extract(payload, '$.id') = ? AND actor = '${WAIT_LIFT_ACTOR}'`).all(id) as { answer: string }[]).map(row => row.answer)
}

describe('one sweep closes an owner wait once its lift holds on the current state', () => {
  it('a wait opened by a faulted answer closes once the current head has green witnesses and a review pass', () => {
    const db = bus()
    observed(db, HEAD)
    const id = opened(db, faultedAnswerLift(HEAD))
    expect(swept(db)).toEqual([])
    witnessed(db, HEAD, 'green')
    reviewed(db, HEAD, 'pass')

    expect(swept(db)).toEqual([`${id} #${CARD} lifted: green witnesses and a review pass on ${HEAD} of pull request #${PR}`])
    expect(closesOf(db, id)).toEqual([`lifted: green witnesses and a review pass on ${HEAD} of pull request #${PR}`])
    expect(stillOpen(db, id)).toBe(false)
  })

  const OPENERS: Record<string, { lift: WaitLift, condition: (db: DatabaseSync) => void, sweep: string, reduced: string }> = {
    'faulted answer on a new head': { lift: faultedAnswerLift(HEAD), condition: db => observed(db, NEW_HEAD), sweep: `lifted: a new head ${NEW_HEAD} on pull request #${PR}`, reduced: `lifted: a new head ${NEW_HEAD} on pull request #${PR}` },
    'dead end on an amend': { lift: { on: DEAD_END_LIFTS, head: HEAD }, condition: db => admitted(db, 'amend'), sweep: `lifted: card #${CARD} was amended`, reduced: `card #${CARD} amended` },
    'dead end on a revive': { lift: { on: DEAD_END_LIFTS, head: HEAD }, condition: db => admitted(db, 'revive'), sweep: `lifted: card #${CARD} was amended`, reduced: `card #${CARD} amended` },
    'empty round on a decision bound to the card': { lift: { on: EMPTY_ROUND_LIFTS, head: HEAD }, condition: db => recordDecision(db, { ts: OPENED_AT, decisionId: 2333, text: `[owner] #${CARD}: go on`, cards: [CARD] }, DECISION_EVENT_READS), sweep: `lifted: a decision bound to card #${CARD} was recorded`, reduced: `lifted: a decision bound to card #${CARD} was recorded` },
    'hold-until on its dependency merged': { lift: { on: [...EMPTY_ROUND_LIFTS, 'dependency-merged'], head: HEAD }, condition: db => put(db, MERGE_DONE, { card: DEPENDENCY, payload: {} }), sweep: `lifted: every dependency of card #${CARD} is merged`, reduced: `lifted: every dependency of card #${CARD} is merged` },
    'growth on the pull request merged': { lift: { on: GROWTH_LIFTS, head: HEAD }, condition: db => put(db, PR_CLOSED, { card: CARD, pr: PR, payload: { merged: true } }), sweep: `lifted: pull request #${PR} merged`, reduced: `card #${CARD} merged` },
  }

  it('each opener has a lift that closes its wait on the current state', () => {
    for (const [name, opener] of Object.entries(OPENERS)) {
      const db = bus()
      observed(db, HEAD)
      admitted(db, null, [DEPENDENCY])
      const id = opened(db, opener.lift)
      expect(swept(db), name).toEqual([])

      opener.condition(db)
      if (opener.sweep === opener.reduced)
        reduce(db, 'pending', busProjections())
      swept(db)

      expect(closesOf(db, id), name).toEqual([opener.sweep])
      expect(reducedAnswerOf(db, id), name).toEqual({ state: 'closed', answer: opener.reduced })
      expect(stillOpen(db, id), name).toBe(false)
      expect(swept(db), name).toEqual([])
    }
  })

  it('a wait whose lift has not happened stays open', () => {
    const db = bus()
    observed(db, HEAD)
    const red = opened(db, faultedAnswerLift(HEAD), 'red witness')
    witnessed(db, HEAD, 'red')
    reviewed(db, HEAD, 'pass')
    expect(swept(db)).toEqual([])

    witnessed(db, HEAD, 'green')
    reviewed(db, HEAD, 'changes')
    expect(swept(db)).toEqual([])
    const ownerOnly = opened(db, { on: ['owner-answer'] }, 'only the owner answers this')
    put(db, PR_CLOSED, { card: CARD, pr: PR, payload: { merged: false } })
    expect(swept(db)).toEqual([])

    expect([stillOpen(db, red), stillOpen(db, ownerOnly)]).toEqual([true, true])
  })
})

function deadEndCard(db: DatabaseSync): void {
  put(db, CARD_STOPPED, { card: CARD, pr: PR, payload: { reason: QUESTION_AGENT } })
  db.prepare('INSERT INTO cards (card_id, state, pr, event_id) VALUES (?, ?, ?, (SELECT max(id) FROM events))').run(CARD, 'stopped', PR)
}

function deadEndWaits(db: DatabaseSync): unknown[] {
  return db.prepare(`SELECT id FROM events WHERE type = '${OWNER_WAIT_OPENED}' AND actor = '${DEAD_END_ACTOR}'`).all()
}

describe('a wait is never opened when its lift already holds, nor twice for one reason', () => {
  it('an opener whose lift already holds opens no wait', () => {
    const db = bus()
    observed(db, HEAD)
    witnessed(db, HEAD, 'green')
    reviewed(db, HEAD, 'pass')
    deadEndCard(db)

    expect(liftHeldAtOpen(db, { pr: PR, lift: faultedAnswerLift(HEAD) })).toBe('passed-on-head')
    expect(new DeadEnds(() => NOW, { decisionCommandOf: cardDecisionCommand, selecting: () => [], events: deadEndEventsOnFakeStore(Rejection, db, DEAD_END_PRODUCT), relaunchesOnItsAnswer }).step()).toEqual([expect.not.stringMatching(/; owner wait Q\d+$/)])
    expect(db.prepare(`SELECT count(*) AS n FROM events WHERE type = '${BOARD_ALARM}'`).get()).toEqual({ n: 1 })
    expect(deadEndWaits(db)).toEqual([])
    put(db, PR_CLOSED, { card: CARD, pr: PR, payload: { merged: true } })
    expect(liftHeldAtOpen(db, { pr: PR, lift: { on: GROWTH_LIFTS } })).toBe('pr-merged')
    expect(liftHeldAtOpen(db, { pr: PR, lift: { on: ['decision', 'amend'] } })).toBeNull()
  })

  it('an opener never opens a second wait for a reason already open on the card', () => {
    const db = bus()
    observed(db, HEAD)
    const first = opened(db, faultedAnswerLift(HEAD), 'the tree cannot be read')
    const ask = { need: 'decision' as const, text: 'the tree cannot be read', card: CARD, pr: PR, lift: faultedAnswerLift(HEAD) }
    expect(openOwnerWait(db, OPENED_AT, 'worker:answer:worker-1', ask, cardBusOnTheFake(db).closedWaitIds())).toBe(first)
    expect(db.prepare(`SELECT count(*) AS n FROM events WHERE type = '${OWNER_WAIT_OPENED}'`).get()).toEqual({ n: 1 })
    const blind = opened(db, faultedAnswerLift(HEAD), 'the tree cannot be read')
    expect([stillOpen(db, first), stillOpen(db, blind)]).toEqual([true, false])
    expect(swept(db)).toEqual([expect.stringContaining(`${blind} #${CARD} refused by the reducer: ${blind} is refused: the same reason is already open on card #${CARD} as ${first}`)])
    expect(opened(db, faultedAnswerLift(HEAD), 'another question')).not.toBe(first)

    const actions = [`allow the downgrade of W1 on #${CARD}`]
    put(db, CARD_WAITING, { card: CARD, payload: { reason: WITNESS_DOWNGRADE, witnesses: ['W1'], actions, bodySha: 'first' } })
    put(db, CARD_WAITING, { card: CARD, payload: { reason: WITNESS_DOWNGRADE, witnesses: ['W1'], actions, bodySha: 'readmitted' } })
    reduce(db, 'pending', busProjections())

    const downgrades = cardBusOnTheFake(db).openOwnerWaits().filter(wait => wait.id.startsWith('W'))
    expect(downgrades).toHaveLength(1)
    const refused = db.prepare(`SELECT json_extract(payload, '$.reason') AS reason FROM events WHERE type = '${REJECTED}'`).all() as { reason: string }[]
    expect(refused).toContainEqual({ reason: expect.stringContaining(`the same reason is already open on card #${CARD} as ${downgrades[0]!.id}`) })
  })
})

const ALARM_KEY = `${BOARD_ALARM}:a-cause:${CARD}`
const PARENT_KEY = `${BOARD_ALARM}:${DEPENDENCY_DROPPED}:${CARD}:${DEPENDENCY}`

interface RaisedAlarm {
  key?: string
  card?: number
  pr?: number
  head?: string
  reason?: string
  digest?: string
}

function alarmed(db: DatabaseSync, { key = ALARM_KEY, card, pr, head, reason = 'a-cause', digest }: RaisedAlarm): void {
  appendEvent(db, { ts: OPENED_AT, type: BOARD_ALARM, actor: 'netwatch', cardId: card ?? null, pr: pr ?? null, head: head ?? null, dedupeKey: key, payload: { reason, detail: 'the cause', ...(digest === undefined ? {} : { digest }) }, legacy: false })
}

function clearingsOf(db: DatabaseSync): unknown[] {
  return (db.prepare(`SELECT dedupe_key AS key, actor, payload FROM events WHERE type = '${BOARD_ALARM_CLEARED}' ORDER BY id`).all() as { key: string, actor: string, payload: string }[]).map(({ key, actor, payload }) => ({ key, actor, payload: JSON.parse(payload) as unknown }))
}

function happened(db: DatabaseSync, ...steps: readonly ((db: DatabaseSync) => void)[]): void {
  for (const step of steps)
    step(db)
  reduce(db, 'pending', busProjections())
}

const cardMerged = (db: DatabaseSync): void => put(db, MERGE_DONE, { card: CARD, pr: PR, head: HEAD })
const cardDropped = (db: DatabaseSync): void => put(db, CARD_DROPPED, { card: CARD, payload: { reason: 'not needed' } })
const prClosed = (merged: boolean) => (db: DatabaseSync): void => put(db, PR_CLOSED, { card: CARD, pr: PR, payload: { merged } })
const cardStarted = (db: DatabaseSync): void => put(db, CARD_STARTED, { card: CARD, payload: { session: 's-1', worktree: '/trees/1', branch: 'feat/a', base: HEAD } })
const headSeen = (head: string) => (db: DatabaseSync): void => observed(db, head)
const amendedTo = (depends: readonly number[]) => (db: DatabaseSync): void => admitted(db, 'amend', depends)

describe('an alarm is closed by the event that ends its cause', () => {
  const ENDED: Record<string, { alarm: RaisedAlarm, end: (db: DatabaseSync) => void, line: string }> = {
    'the card merges': { alarm: { card: CARD }, end: cardMerged, line: `card #${CARD} is merged` },
    'the pull request of the card merges': { alarm: { card: CARD, digest: 'd1' }, end: prClosed(true), line: `card #${CARD} is merged` },
    'the card is dropped': { alarm: { card: CARD }, end: cardDropped, line: `card #${CARD} is dropped` },
    'the pull request merges': { alarm: { pr: PR }, end: prClosed(true), line: `pull request #${PR} merged` },
    'the pull request closes': { alarm: { pr: PR, digest: 'd2' }, end: prClosed(false), line: `pull request #${PR} closed` },
    'the head moves': { alarm: { card: CARD, pr: PR, head: HEAD }, end: headSeen(NEW_HEAD), line: `pull request #${PR} has a new head ${NEW_HEAD}` },
    'the idle card starts': { alarm: { card: CARD, reason: IDLE_SLOT }, end: cardStarted, line: `card #${CARD} started` },
    'the card no longer names its dropped parent': { alarm: { key: PARENT_KEY, card: CARD, reason: DEPENDENCY_DROPPED }, end: amendedTo([DEPENDENCY + 1]), line: `card #${CARD} no longer depends on #${DEPENDENCY}` },
  }

  it('an alarm is cleared once when its card merges, its pull request closes or its head moves', () => {
    for (const [name, { alarm, end, line }] of Object.entries(ENDED)) {
      const db = bus()
      happened(db, each => admitted(each, null, [DEPENDENCY]), headSeen(HEAD), each => alarmed(each, alarm))
      expect(swept(db), name).toEqual([])

      happened(db, end)

      expect(swept(db), name).toEqual([expect.stringMatching(new RegExp(`^alarm \\d+ cleared: ${line}$`))])
      expect(swept(db), name).toEqual([])
      const key = alarm.key ?? ALARM_KEY
      expect(clearingsOf(db), name).toEqual([{ key: `${BOARD_ALARM_CLEARED}:${key}`, actor: WAIT_LIFT_ACTOR, payload: { reason: alarm.reason ?? 'a-cause', ...(alarm.digest === undefined ? {} : { digest: alarm.digest }), alarm: key } }])
    }
  })

  const STANDING: Record<string, { alarm: RaisedAlarm, before?: (db: DatabaseSync) => void, after: readonly ((db: DatabaseSync) => void)[] }> = {
    'the same head is observed again': { alarm: { card: CARD, pr: PR, head: HEAD }, after: [headSeen(HEAD)] },
    'a pull request alarm without a head sees a new head': { alarm: { pr: PR }, after: [headSeen(NEW_HEAD)] },
    'the bus has not observed the alarmed head yet': { alarm: { pr: PR, head: NEW_HEAD }, after: [] },
    'the card of another cause starts': { alarm: { card: CARD }, after: [cardStarted] },
    'the pull request closes and is observed again': { alarm: { pr: PR }, after: [prClosed(false), headSeen(HEAD)] },
    'the pull request of a card alarm closes unmerged': { alarm: { card: CARD }, after: [prClosed(false)] },
    'the card is dropped and admitted again': { alarm: { card: CARD }, after: [cardDropped, each => admitted(each, null)] },
    'the amend keeps the dropped parent': { alarm: { key: PARENT_KEY, card: CARD, reason: DEPENDENCY_DROPPED }, after: [amendedTo([DEPENDENCY])] },
    'the amend of another cause leaves the parent': { alarm: { key: PARENT_KEY, card: CARD }, after: [amendedTo([])] },
    'the alarm names neither a card nor a pull request': { alarm: { head: HEAD }, after: [headSeen(NEW_HEAD), cardMerged] },
    'the alarm is one its own writer clears': { alarm: { card: CARD, reason: FOREIGN_DIVERGENCE }, after: [cardMerged] },
    'the card had ended before the alarm': { alarm: { card: CARD }, before: cardMerged, after: [prClosed(true)] },
  }

  it('an alarm whose cause still stands is not cleared', () => {
    for (const [name, { alarm, before, after }] of Object.entries(STANDING)) {
      const db = bus()
      happened(db, each => admitted(each, null, [DEPENDENCY]), headSeen(HEAD), ...(before === undefined ? [] : [before]), each => alarmed(each, alarm), ...after)

      expect(swept(db).filter(line => line.startsWith('alarm ')), name).toEqual([])
      expect(clearingsOf(db), name).toEqual([])
    }
  })

  it('an alarm on a card dropped before it and admitted again is cleared by the next end of the card', () => {
    const db = bus()
    happened(db, each => admitted(each, null), cardDropped, each => admitted(each, null), each => alarmed(each, { card: CARD }), cardDropped)
    expect(swept(db)).toEqual([expect.stringMatching(new RegExp(`cleared: card #${CARD} is dropped$`))])
  })

  it('the reasons the sweep reads are the ones their raisers write', () => {
    expect([IDLE_SLOT_ALARM, DEPENDENCY_DROPPED_ALARM, ALARMS_CLEARED_BY_THEIR_WRITER]).toEqual([IDLE_SLOT, DEPENDENCY_DROPPED, [FOREIGN_DIVERGENCE, OWNER_WORD_UNREAD_ALARM]])
  })
})

describe('a stop on an open question leaves by the event that answers it', () => {
  function stoppedOnAQuestion(db: DatabaseSync): void {
    happened(db, each => admitted(each, null), cardStarted, each => put(each, CARD_STOPPED, { card: CARD, payload: { reason: QUESTION_AGENT, code: OPEN_QUESTION, detail: 'which path?' } }))
  }

  function queuedLaunches(db: DatabaseSync): string[] {
    return (db.prepare(`SELECT task_key FROM tasks WHERE card_id = ? AND queue = 'launch' AND state = 'queued'`).all(CARD) as { task_key: string }[]).map(row => row.task_key)
  }

  it('a stop on a question is lifted by an amend of its card and queues the launch again', () => {
    const db = bus()
    stoppedOnAQuestion(db)
    const id = opened(db, { on: ['decision', 'amend'] }, 'which path?')
    expect(swept(db)).toEqual([])
    expect(queuedLaunches(db)).toEqual([])

    admitted(db, 'amend')

    expect(swept(db)).toEqual([`${id} #${CARD} lifted: card #${CARD} was amended`, expect.stringMatching(new RegExp(`^stop \\d+ #${CARD} lifted: card #${CARD} was amended; queued: launch$`))])
    expect(stillOpen(db, id)).toBe(false)
    expect(queuedLaunches(db)).toHaveLength(1)
    expect(swept(db)).toEqual([])
    expect(queuedLaunches(db)).toHaveLength(1)
  })

  it('a stop on a question stays while a decision wait of its card is open and after an admission that is no amend', () => {
    const db = bus()
    stoppedOnAQuestion(db)
    happened(db, each => admitted(each, null))
    expect(swept(db)).toEqual([])

    happened(db, each => admitted(each, 'amend'))
    const id = opened(db, { on: ['owner-answer'] }, 'only the owner answers this')

    expect(stillOpen(db, id)).toBe(true)
    expect(swept(db)).toEqual([])
    expect(queuedLaunches(db)).toEqual([])
  })

  it('a stop of another code is not lifted by an amend', () => {
    const db = bus()
    happened(db, each => admitted(each, null), cardStarted, each => put(each, CARD_STOPPED, { card: CARD, payload: { reason: QUESTION_AGENT, detail: 'which path?' } }), each => admitted(each, 'amend'))
    expect(swept(db)).toEqual([])
  })
})

describe('a wait opened before lifts were data closes through the same sweep', () => {
  const BEFORE_LIFTS: Record<string, { actor: string, text: string }> = {
    'dead end': { actor: DEAD_END_ACTOR, text: `card #${CARD} is at a dead end in state stopped` },
    'empty round': { actor: 'worker:answer:worker-1', text: `card #${CARD} waits for the owner: an answer round after its question.agent stop left nothing, so no answer round runs until a decision bound to the card, an amend or a new head` },
    'faulted answer': { actor: 'worker:answer:worker-1', text: `pull request #${PR} conflicts with main at ${HEAD}, and the tree /trees/${CARD} of card #${CARD} cannot be read to answer it: EBADF` },
  }

  it('a lift-less wait of a known opener closes on its opener\'s lift and one of an unknown opener stays with the owner', () => {
    const db = bus()
    observed(db, HEAD)
    const known = Object.entries(BEFORE_LIFTS).map(([name, wait]) => [name, openOwnerWait(db, OPENED_AT, wait.actor, { need: 'decision', text: wait.text, card: CARD, pr: PR })] as const)
    const unknown = openOwnerWait(db, OPENED_AT, 'policy', { need: 'decision', text: 'which path for the card?', card: CARD, pr: PR })
    reduce(db, 'pending', busProjections())
    expect(swept(db)).toEqual([])

    witnessed(db, HEAD, 'green')
    reviewed(db, HEAD, 'pass')
    swept(db)

    for (const [name, id] of known)
      expect([name, closesOf(db, id)]).toEqual([name, [`lifted: green witnesses and a review pass on ${HEAD} of pull request #${PR}`]])
    expect(stillOpen(db, unknown)).toBe(true)
  })
})

describe('the rules of the sweep decide over readings alone', () => {
  it('an old wait takes the dead end row first, then the given rows in their order, else no lift', () => {
    const wait = { actor: 'worker:answer:worker-1', text: 'which path?', card: CARD }
    const rows: WaitLiftParts['unliftedWaitRows'] = [
      { recognises: () => false, lift: { on: ['decision'] } },
      { recognises: () => true, lift: { on: ['amend'] } },
      { recognises: () => true, lift: { on: ['new-head'] } },
    ]
    expect(liftOfAWaitOpenedBeforeLifts({ ...wait, actor: DEAD_END_ACTOR }, rows)).toEqual({ on: DEAD_END_LIFTS })
    expect(liftOfAWaitOpenedBeforeLifts(wait, rows)).toEqual({ on: ['amend'] })
    expect(liftOfAWaitOpenedBeforeLifts(wait, [])).toBeNull()
  })

  it('a lifted stop queues the answer for the answer node, else the launch of its generation, and nothing in another state', () => {
    const taskOf = (state: string, actor: string | null, pr: number | null, head: string | null = HEAD, generation: string | null = 'g1'): unknown =>
      taskAfterALiftedStop({ event: 9, card: CARD, pr, actor }, { waits: { cardsWithAState: () => new Map([[CARD, state]]), currentHeadOf: () => head }, launchGenerationOf: () => generation })
    expect(taskOf('stopped', 'worker:answer:w', PR)).toEqual({ queue: 'answer', cardId: CARD, pr: PR, head: HEAD, stop: 9 })
    expect(taskOf('queued', 'worker:answer:w', PR, null)).toEqual({ queue: 'answer', cardId: CARD, pr: PR, stop: 9 })
    expect(taskOf('stopped', 'worker:answer:w', null)).toEqual({ queue: 'answer', cardId: CARD, stop: 9 })
    expect(taskOf('stopped', 'worker:launch:w', PR)).toEqual({ queue: 'launch', cardId: CARD, generation: 'g1' })
    expect(taskOf('stopped', null, null, HEAD, null)).toBeNull()
    expect(taskOf('running', 'worker:answer:w', PR)).toBeNull()
  })
})

describe('the composition root runs the sweep', () => {
  it('the supervisor\'s order tick closes a wait whose lift holds', () => {
    const db = bus()
    observed(db, HEAD)
    const id = opened(db, faultedAnswerLift(HEAD))
    witnessed(db, HEAD, 'green')
    reviewed(db, HEAD, 'pass')

    const lines = supervisorTicks(db).step()
    reduce(db, 'pending', busProjections())

    expect(lines).toEqual(expect.arrayContaining([expect.stringContaining(`${id} #${CARD} lifted: green witnesses and a review pass on ${HEAD}`)]))
    expect(stillOpen(db, id)).toBe(false)
  })

  it('the root puts the sweep among the ticks it steps and reads the lift of a lift-less wait from its opener', () => {
    const source = readFileSync(COMPOSITION, 'utf8')
    const ticks = source.slice(source.indexOf('export function orderAndShardTermTicks('))
    expect(ticks).toMatch(/const ticks = \[busOrderTick\(db, root\), .*waitLiftsTick\(db, /)
    expect(ticks).toContain('ticks.flatMap(tick => tick.step())')
    expect(source).toContain('new WaitLifts(clock, waitLiftParts(db, clock))')
    expect(source).toContain('unliftedWaitRows: unliftedWaitRowsOfTheAnswerNode(),')
    expect(source).toMatch(/function unliftedWaitRowsOfTheAnswerNode\(\).*\n {2}return \[\n {4}\{ recognises: wait => isEmptyRoundWaitText\(wait\.text, wait\.card\), lift: \{ on: EMPTY_ROUND_LIFTS \} \},\n {4}\{ recognises: wait => isFaultedAnswerWaitText\(wait\.text\), lift: faultedAnswerLift\(null\) \},\n {2}\]\n/)
    expect(source).toContain('launchGenerationOf: card => launchGenerationOf(LAUNCH_BUS.launches(db), card),')
    expect(source).toContain('pathsOutsideTheTouches: (card, paths) => pathsOutsideTheBody(db, card, paths),')
  })
})

describe('the gate refuses a lift that names no condition', () => {
  it('an owner wait whose lift is empty or unknown is refused and a named lift is written as data', () => {
    const db = bus()
    expect(() => openOwnerWait(db, OPENED_AT, 'policy', { need: 'decision', text: 'which path?', card: CARD, lift: { on: [] } })).toThrow(/names a lift/)
    expect(() => openOwnerWait(db, OPENED_AT, 'policy', { need: 'decision', text: 'which path?', card: CARD, lift: { on: ['someday' as never] } })).toThrow(/names a lift/)
    openOwnerWait(db, OPENED_AT, 'policy', { need: 'decision', text: 'which path?', card: CARD, pr: PR, lift: { on: ['new-head'], head: HEAD } })
    const written = db.prepare(`SELECT json_extract(payload, '$.lift') AS lift FROM events WHERE type = '${OWNER_WAIT_OPENED}'`).get() as { lift: string }
    expect(isWaitLift(JSON.parse(written.lift))).toBe(true)
  })

  it('a card-merged lift names a positive whole card and a touches-cover lift names at least one path', () => {
    expect(isWaitLift({ on: ['card-merged'], card: 2290 })).toBe(true)
    for (const card of [0, -1, 2.5, '2290'])
      expect(isWaitLift({ on: ['card-merged'], card }), String(card)).toBe(false)
    expect(isWaitLift({ on: ['touches-cover'], paths: ['scripts/a.ts'] })).toBe(true)
    expect(isWaitLift({ on: ['touches-cover'], paths: [] })).toBe(false)
    expect(isWaitLift({ on: ['touches-cover'], paths: [1] })).toBe(false)
  })
})

describe('a clean update moves the card past its question stop', () => {
  const UPDATED_PR = 2198
  const UPDATED_CARD = UPDATED_PR + 100
  const OLD = sha('a')
  const UPDATED = sha('d')
  const benches: MergeBench[] = []

  afterEach(() => {
    for (const made of benches.splice(0))
      made.close()
    vi.restoreAllMocks()
  })

  function settled(bench: MergeBench): void {
    bench.tick()
    bench.tick()
  }

  function appended(bench: MergeBench, type: string, head: string, payload: Record<string, unknown>): void {
    sequence += 1
    appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type, actor: 'worker:update:worker-1', cardId: UPDATED_CARD, pr: UPDATED_PR, head, dedupeKey: `fixture:${type}:${sequence}`, payload, legacy: false })
  }

  function candidatesOf(bench: MergeBench): { answer: (string | undefined)[], review: (string | undefined)[] } {
    const ts = bench.clock.now().toISOString()
    return {
      answer: answerCandidatesOf(bench.db, ts).filter(task => task.cardId === UPDATED_CARD).map(task => task.head),
      review: reviewCandidates(candidatesOnTheFake(bench.db), ts).filter(task => task.cardId === UPDATED_CARD).map(task => task.head),
    }
  }

  it('after a clean update to a new head with no open question no changes verdict and no red check the card routes to review and no answer round is queued', () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const bench = liveBench()
    benches.push(bench)
    bench.gitHub.open({ number: UPDATED_PR, head: OLD, mergeable_state: 'blocked' })
    appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'policy', cardId: UPDATED_CARD, pr: null, head: null, dedupeKey: `fixture:${UPDATED_CARD}:admitted`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: 'admission-1' }, legacy: false })
    settled(bench)
    appended(bench, CARD_STOPPED, OLD, { reason: QUESTION_AGENT, detail: 'which path?' })
    settled(bench)
    expect(candidatesOf(bench).answer).toEqual([OLD])

    appended(bench, UPDATE_DONE, OLD, { from: OLD, to: UPDATED, carried: null, why: 'main moved under the layers', clean: true })
    bench.gitHub.open({ number: UPDATED_PR, head: UPDATED, mergeable_state: 'clean' })
    settled(bench)

    expect(candidatesOf(bench)).toEqual({ answer: [], review: [UPDATED] })
  })
})
