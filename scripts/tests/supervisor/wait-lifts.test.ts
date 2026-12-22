import type { WaitLift } from '../../core/stored-event.js'
import type { WaitLiftParts } from '../../supervisor/wait-lifts.js'
import type { FakeTick, FakeWaitLiftProduct } from '../bus/bus-fake.js'
import type { Clock } from '../bus/github-fake.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WINDOW_WHO } from '../../../src/card/parking.js'
import { pathsOutsideTheBody } from '../../core/card-bodies.js'
import { withDecidedContinuations } from '../../core/card-decisions.js'
import { cardsNobodyHoldsOn } from '../../core/cards-nobody-holds.js'
import { BOARD_ALARM, CARD_ADMITTED, CARD_STOPPED, CARD_WAITING, MERGE_DONE, OWNER_WAIT_CLOSED, OWNER_WAIT_OPENED, PR_CLOSED, PR_OBSERVED, QUESTION_AGENT, REJECTED, REVIEW_RECORDED, UPDATE_DONE, WITNESS_DOWNGRADE, WITNESS_RECORDED } from '../../core/events.js'
import { mergedCards, ofCard as pullsOfCard } from '../../core/pr-readings.js'
import { isWaitLift, Rejection } from '../../core/stored-event.js'
import { answerCandidates } from '../../nodes/answer/answer-candidates.js'
import { faultedAnswerLift, isFaultedAnswerWaitText } from '../../nodes/answer/answer-executor.js'
import { relaunchesOnItsAnswer } from '../../nodes/answer/answered-stop-route.js'
import { EMPTY_ROUND_LIFTS, isEmptyRoundWaitText } from '../../nodes/answer/duties/source.js'
import { launchGenerationOf } from '../../nodes/launch/launch-candidates.js'
import { GROWTH_LIFTS } from '../../nodes/update/update-executor.js'
import { recordDecision } from '../../policy/decisions/index.js'
import { decisionsInForceAt } from '../../policy/shards.js'
import { DEAD_END_ACTOR, DEAD_END_LIFTS, DeadEnds, UNMEASURED_ROUND_MINUTES } from '../../supervisor/dead-ends.js'
import { reviewCandidates } from '../../supervisor/derive-queues.js'
import { WAIT_LIFT_ACTOR, WaitLifts } from '../../supervisor/wait-lifts.js'
import { answerPartsOnFakeStore, busOnFakeStore, deadEndEventsOnFakeStore, decisionEventReadsOnFakeStore, openOwnerWaitOnFakeStore, orderAndShardTermTicksOnFakeStore, waitLiftPartsOnFakeStore } from '../bus/bus-fake.js'
import { sha } from '../bus/github-fake.js'
import { benchOrderTick, projectionsOnTheFake as busProjections, cardBusOnTheFake, LAUNCH_BUS, liveBench } from '../bus/merge-bench.js'
import { RULES } from '../bus/merge-detection.js'

const { appendEvent, liftHeldAtOpen, openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const openOwnerWait = openOwnerWaitOnFakeStore(Rejection)
const DECISION_EVENT_READS = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)
const ANSWER = answerPartsOnFakeStore(Rejection, { cardsOf: cardBusOnTheFake, rules: RULES, continued: withDecidedContinuations, pullsOfCard, windowWho: WINDOW_WHO })
const DEAD_END_PRODUCT = { cardsOf: cardBusOnTheFake, holdsOf: cardBusOnTheFake, mergedCards, decisionsAt: decisionsInForceAt, openOwnerWait: openOwnerWaitOnFakeStore(Rejection), nobodyHolds: (db: DatabaseSync, heldElsewhere: readonly string[], ignoredActor: string) => cardsNobodyHoldsOn(cardBusOnTheFake(db), heldElsewhere, ignoredActor) }
const WALL_CLOCK = { now: () => new Date() } as Clock
const COMPOSITION = path.resolve(import.meta.dirname, '../../supervisor/composition.ts')

const liftOfAWaitOpenedBeforeLifts: WaitLiftParts['liftOfAnUnliftedWait'] = ({ actor, text, card }) => {
  if (actor === DEAD_END_ACTOR)
    return { on: DEAD_END_LIFTS }
  if (isEmptyRoundWaitText(text, card))
    return { on: EMPTY_ROUND_LIFTS }
  return isFaultedAnswerWaitText(text) ? faultedAnswerLift(null) : null
}

const LIFTS: FakeWaitLiftProduct = { cardsOf: cardBusOnTheFake, holdsOf: cardBusOnTheFake, mergedCards, decisionsAt: decisionsInForceAt, pathsOutsideTheBody, launchGenerationOf: (db, card) => launchGenerationOf(LAUNCH_BUS, db, card), liftOfAnUnliftedWait: liftOfAWaitOpenedBeforeLifts }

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
  const lines = new WaitLifts(db, () => NOW, waitLiftPartsOnFakeStore(Rejection, db, () => NOW, LIFTS)).step()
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
    expect(new DeadEnds(db, () => NOW, { selecting: () => [], events: deadEndEventsOnFakeStore(Rejection, db, DEAD_END_PRODUCT), relaunchesOnItsAnswer }).step()).toEqual([expect.not.stringMatching(/; owner wait Q\d+$/)])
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
    expect(source).toContain('new WaitLifts(db, clock, waitLiftParts(db, clock))')
    expect(source).toContain('liftOfAnUnliftedWait: liftOfAWaitOpenedBeforeLifts,')
    const unlifted = source.slice(source.indexOf('export function liftOfAWaitOpenedBeforeLifts('))
    expect(unlifted).toMatch(/^.*\n {2}if \(wait\.actor === DEAD_END_ACTOR\)\n {4}return \{ on: DEAD_END_LIFTS \}\n {2}if \(isEmptyRoundWaitText\(wait\.text, wait\.card\)\)\n {4}return \{ on: EMPTY_ROUND_LIFTS \}\n {2}if \(isFaultedAnswerWaitText\(wait\.text\)\)\n {4}return faultedAnswerLift\(null\)\n {2}return null\n/)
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
      answer: answerCandidates(bench.db, ts, ANSWER).filter(task => task.cardId === UPDATED_CARD).map(task => task.head),
      review: reviewCandidates(bench.db, ts, RULES).filter(task => task.cardId === UPDATED_CARD).map(task => task.head),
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
