import type { CardsSelected, NodeCandidates } from '../../ci/card-automaton.js'
import type { BusQueueSource } from '../../core/bus-contract.js'
import type { DeadEndEvents, DeadEndParts } from '../../supervisor/dead-ends.js'
import type { RouteNode } from '../../supervisor/route-table.js'
import type { GitHub } from '../../window/requests/reach.js'
import type { RequestTools } from '../../window/requests/request.js'
import type { RequestOutcome } from '../../window/window-requests.js'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { registerCardFunctions } from '../../../src/card/grammar.js'
import { WINDOW_WHO } from '../../../src/card/parking.js'
import { witnessesOf } from '../../../src/card/witness-fields.js'
import { selectingNodes } from '../../ci/card-automaton.js'
import * as cardStates from '../../core/card-automaton.js'
import { reviewsTheCardDecisionReopens, withDecidedContinuations } from '../../core/card-decisions.js'
import { cardsNobodyHoldsOn } from '../../core/cards-nobody-holds.js'
import { BOARD_ALARM, CARD_ADMITTED, CARD_DEFERRED, CARD_HELD, CARD_MOVED, CARD_RELEASED, CARD_STARTED, CARD_STOPPED, OWNER_WAIT_CLOSED, OWNER_WAIT_OPENED, PR_OBSERVED, QUESTION_AGENT, QUESTION_OWNER, REJECTED, REVIEW_RECORDED, TASK_ENQUEUED, TASK_REQUEUED, WINDOW_REQUEST, WITNESS_RECORDED } from '../../core/events.js'
import { ANSWER_SOURCE, CARD_BLOCKS, OWNER, ownerQuestionAnsweredOn } from '../../core/inbox.js'
import { mainsSinceLastMechanics, mergedCards, ofPr as pullOf, all as pullRequests, ofCard as pullsOfCard } from '../../core/pr-readings.js'
import { Rejection } from '../../core/stored-event.js'
import { answerSource } from '../../nodes/answer/answer-candidates.js'
import { relaunchesOnItsAnswer } from '../../nodes/answer/answered-stop-route.js'
import { launchSource } from '../../nodes/launch/launch-candidates.js'
import { mergeCandidates, mergeSource } from '../../nodes/merge/merge-candidates.js'
import { updateCandidates, updateSource } from '../../nodes/update/update-candidates.js'
import { witnessSource } from '../../nodes/witness/witness-candidates.js'
import { sayToOwnerChannel } from '../../owner/channel.js'
import { decisionsInForceAt } from '../../policy/shards.js'
import { ANSWERED_ADMISSION, brokenRouteLine, DEAD_END_ACTOR, DeadEnds, UNMEASURED_ROUND_MINUTES } from '../../supervisor/dead-ends.js'
import { causeGoneSource, closeCandidates, downgradeParkedSource, dueAgainSource, noCardTreeSource, restartSource, reviewCandidates, settleSource, stopNoLongerHoldsSource } from '../../supervisor/derive-queues.js'
import { unendedStarts } from '../../supervisor/expected-time.js'
import { ROUTE_STATES } from '../../supervisor/route-table.js'
import { RequestContext } from '../../window/requests/context.js'
import { requeue } from '../../window/requests/requeue.js'
import { requestFromWindow, WindowRequests } from '../../window/window-requests.js'
import { answerPartsOnFakeStore, busOnFakeStore, composeBusOnFakeStore, deadEndEventsOnFakeStore, FAKE_LATER_SHARDS, FAKE_OWNER_QUESTION_ANSWERED, leaseHolderReadsOnFakeStore, openOwnerWaitOnFakeStore, registerFakeQueueFunctions, slicesOnFakeStore, windowRequestBusOnFakeStore, witnessBusOnFakeStore } from '../bus/bus-fake.js'
import { BUS_CONTRACT, projectionsOnTheFake as busProjections, cardBusOnTheFake, LAUNCH_BUS } from '../bus/merge-bench.js'
import { contract, decisionReadsOnTheCard, QUEUES, RULES } from '../bus/merge-detection.js'
import { UPDATE } from '../bus/update-detection.js'

const { appendEvent, openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const { ownerWait: openOwnerWait } = LAUNCH_BUS
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const LEASE_HOLDER_READS = leaseHolderReadsOnFakeStore(Rejection)
const slicesOf = slicesOnFakeStore(Rejection)
const COMPOSITION = readFileSync(path.resolve(import.meta.dirname, '../../supervisor/composition.ts'), 'utf8')

const composeBus = composeBusOnFakeStore({
  cardFunctions: (db) => {
    registerCardFunctions(db, CARD_BLOCKS)
    registerFakeQueueFunctions(Rejection, db, mergedCards)
  },
  questionAnswered: (db, stop) => ownerQuestionAnsweredOn(cardBusOnTheFake(db), stop, cardId => pullsOfCard(db, cardId).filter(row => row.state === 'merged').map(row => row.event_id)),
})

const PRS = { all: pullRequests, ofPr: pullOf, mainsSinceLastMechanics }
const questionAnswered = (stop: string): string => `(${FAKE_OWNER_QUESTION_ANSWERED}(${stop}.id) = 1)`
const NAMED_QUEUE_SOURCES: readonly { node: string, source: BusQueueSource }[] = [
  { node: 'answer', source: noCardTreeSource(QUEUES, PRS) },
  { node: 'witness', source: witnessSource({ bus: witnessBusOnFakeStore(Rejection, contract, RULES), namesWitnesses: row => typeof row.text === 'string' && witnessesOf(row.text).length > 0 }) },
  { node: 'merge', source: mergeSource({ rules: RULES, laterShards: FAKE_LATER_SHARDS }) },
  { node: 'answer', source: downgradeParkedSource(QUEUES, PRS) },
  { node: 'merge', source: dueAgainSource(QUEUES, PRS, (db, ts) => [...mergeCandidates(db, ts, RULES), ...updateCandidates(db, ts, UPDATE)]) },
  { node: 'update', source: updateSource(UPDATE) },
  { node: 'review', source: causeGoneSource(QUEUES, PRS, (db, ts) => reviewsTheCardDecisionReopens(decisionReadsOnTheCard(db, ts), reviewCandidates(db, ts, RULES), QUEUES.keyOf, key => UPDATE.bus.taskRow(db, key))) },
  { node: 'answer', source: stopNoLongerHoldsSource(QUEUES, PRS, questionAnswered, cardBusOnTheFake) },
  { node: 'window', source: settleSource(QUEUES, PRS, cardBusOnTheFake) },
  { node: 'restart', source: restartSource(PRS, RULES) },
  { node: 'answer', source: answerSource(answerPartsOnFakeStore(Rejection, { cardsOf: cardBusOnTheFake, rules: RULES, continued: withDecidedContinuations, pullsOfCard, windowWho: WINDOW_WHO })) },
  { node: 'launch', source: launchSource(LAUNCH_BUS) },
]

function sourceSelects(source: BusQueueSource): CardsSelected {
  return (db, ts) => [...(source.requeue?.(db, ts) ?? []).map(row => row.card_id), ...(source.enqueue?.(db, ts) ?? []).map(task => task.cardId)]
}

function cardsDeferredByTheOwner(db: DatabaseSync): number[] {
  const lastPerCard = (type: typeof CARD_DEFERRED | typeof CARD_MOVED): Map<number, number> => new Map(slicesOf(db).slice(type, []).filter(event => event.card !== null).map(event => [event.card!, event.id]))
  const moved = lastPerCard(CARD_MOVED)
  return [...lastPerCard(CARD_DEFERRED)].filter(([card, id]) => (moved.get(card) ?? 0) < id).map(([card]) => card)
}

const CANDIDATES: readonly NodeCandidates[] = [
  ...NAMED_QUEUE_SOURCES.map(({ node, source }) => ({ node, selects: sourceSelects(source) })),
  { node: 'review', selects: (db, ts) => reviewCandidates(db, ts, RULES).map(task => task.cardId) },
  { node: 'merge', selects: (db, ts) => mergeCandidates(db, ts, RULES).map(task => task.cardId) },
  { node: 'close', selects: (db, ts) => closeCandidates(db, ts, RULES).map(task => task.cardId) },
  { node: 'supervisor', selects: db => unendedStarts(LEASE_HOLDER_READS, db).map(start => start.card_id) },
  { node: OWNER, selects: db => [...deadEndEvents(db).cardsOfUnclosedOwnerWaits(), ...cardsDeferredByTheOwner(db)] },
]

function deadEndEvents(db: DatabaseSync): DeadEndEvents {
  return deadEndEventsOnFakeStore(Rejection, db, {
    cardsOf: cardBusOnTheFake,
    holdsOf: cardBusOnTheFake,
    mergedCards,
    decisionsAt: decisionsInForceAt,
    openOwnerWait: openOwnerWaitOnFakeStore(Rejection),
    nobodyHolds: (at, heldElsewhere, ignoredActor) => cardsNobodyHoldsOn(cardBusOnTheFake(at), heldElsewhere, ignoredActor),
  })
}

function deadEndParts(db: DatabaseSync): DeadEndParts {
  return { selecting: (card, ts) => selectingNodes(db, ts, CANDIDATES, card), events: deadEndEvents(db), relaunchesOnItsAnswer }
}

function cardAutomatonOfTheRoot(): { states: string[], ends: string[] } {
  const [, states, ends] = /return automatonOf\(\[([^\]]+)\], \[([^\]]+)\], CARD_CONDITIONS\)/.exec(COMPOSITION)!
  const named = (names: string): string[] => names.split(', ').map(name => String((cardStates as Readonly<Record<string, unknown>>)[name]))
  return { states: named(states!), ends: named(ends!) }
}

const LAST_EVENT_AT = '2026-11-18T08:00:00.000Z'
const PAST_THE_ROUND = new Date(Date.parse(LAST_EVENT_AT) + (UNMEASURED_ROUND_MINUTES + 5) * 60_000)
const WITHIN_THE_ROUND = new Date(Date.parse(LAST_EVENT_AT) + (UNMEASURED_ROUND_MINUTES - 5) * 60_000)
const HEAD = 'a'.repeat(40)

interface FixtureEvent {
  type: string
  payload: Record<string, unknown>
}

interface DeadEndShape {
  card: number
  state: string
  events: readonly FixtureEvent[]
  named: string
  selectedBy?: string
  routed?: RouteNode
}

const DEAD_END_SHAPES: Record<string, DeadEndShape> = {
  'red CI with no move': { card: 1975, state: 'in_review', events: [{ type: PR_OBSERVED, payload: { ci: 'red', head: HEAD } }], named: 'in_review', routed: 'review' },
  'takeover hold': { card: 1999, state: 'in_review', events: [{ type: CARD_HELD, payload: { takeover: 1, reason: 'window takeover' } }], named: 'in_review', routed: 'review' },
  'owner refusal with no route': { card: 2007, state: 'stopped', events: [{ type: CARD_STOPPED, payload: { reason: QUESTION_OWNER } }, { type: OWNER_WAIT_OPENED, payload: { id: 'Q2007', need: 'decision', text: 'go on?' } }, { type: OWNER_WAIT_CLOSED, payload: { id: 'Q2007', answer: 'no', request: 1 } }], named: `stopped (${QUESTION_OWNER})` },
  'owner stop missing answer sessions': { card: 1989, state: 'stopped', events: [{ type: CARD_STOPPED, payload: { reason: QUESTION_OWNER } }], named: `stopped (${QUESTION_OWNER})` },
  'review never queued after a red witness': { card: 2010, state: 'in_review', events: [{ type: WITNESS_RECORDED, payload: { verdict: 'red', head: HEAD } }], named: 'in_review', routed: 'review' },
  'held stop on a generated twin': { card: 2004, state: 'stopped', events: [{ type: CARD_STOPPED, payload: { reason: 'conflict', paths: ['contract/module-files.json'] } }], named: 'stopped (conflict)', routed: 'answer' },
  'ghost session': { card: 2020, state: 'running', events: [{ type: CARD_STARTED, payload: { session: 'ghost-session' } }], named: 'running', selectedBy: 'supervisor', routed: 'launch' },
}

const buses: DatabaseSync[] = []
const channels: string[] = []

afterEach(() => {
  for (const bus of buses.splice(0))
    bus.close()
  for (const channel of channels.splice(0))
    rmSync(channel, { recursive: true, force: true })
})

function bus(): DatabaseSync {
  const db = composeBus(openBus(':memory:'))
  buses.push(db)
  return db
}

function placed(db: DatabaseSync, shape: DeadEndShape): void {
  let last = 0
  shape.events.forEach((event, index) => {
    appendEvent(db, { ts: LAST_EVENT_AT, type: event.type, actor: 'netwatch', cardId: shape.card, pr: null, head: null, dedupeKey: `fixture:${shape.card}:${index}`, payload: event.payload, legacy: false })
    last = Number((db.prepare('SELECT max(id) AS id FROM events').get() as { id: number }).id)
  })
  db.prepare('INSERT OR REPLACE INTO cards (card_id, state, pr, event_id) VALUES (?, ?, NULL, ?)').run(shape.card, shape.state, last)
}

function alarmsOf(db: DatabaseSync, card: number): string[] {
  return (db.prepare(`SELECT json_extract(payload, '$.reason') AS reason FROM events WHERE type = '${BOARD_ALARM}' AND card_id = ? AND actor = '${DEAD_END_ACTOR}'`).all(card) as { reason: string }[]).map(row => row.reason)
}

function waitsOf(db: DatabaseSync, card: number): string[] {
  return (db.prepare(`SELECT json_extract(payload, '$.text') AS text FROM events WHERE type = '${OWNER_WAIT_OPENED}' AND card_id = ? AND actor = '${DEAD_END_ACTOR}'`).all(card) as { text: string }[]).map(row => row.text)
}

function detector(db: DatabaseSync, at: Date = PAST_THE_ROUND): DeadEnds {
  return new DeadEnds(db, () => at, deadEndParts(db))
}

describe('the route table the dead-end judge reads', () => {
  it('covers every state of the card automaton that is not an end', () => {
    const automaton = cardAutomatonOfTheRoot()
    expect([...ROUTE_STATES].sort()).toEqual(automaton.states.filter(state => !automaton.ends.includes(state)).sort())
  })
})

interface ReviewedReadyCard {
  card: number
  decision: 'auto' | 'owner'
  verdict: 'pass' | 'changes'
  routed: RouteNode | null
}

const REVIEWED_READY_CARDS: Record<string, ReviewedReadyCard> = {
  'an owner card whose last review passed': { card: 2820, decision: 'owner', verdict: 'pass', routed: null },
  'an auto card whose last review passed': { card: 2841, decision: 'auto', verdict: 'pass', routed: 'merge' },
  'an owner card whose last review asked for changes': { card: 2821, decision: 'owner', verdict: 'changes', routed: 'answer' },
  'an auto card whose last review asked for changes': { card: 2842, decision: 'auto', verdict: 'changes', routed: 'answer' },
}

describe('a ready card stalled after its review moves by its decision and its verdict', () => {
  it.each(Object.entries(REVIEWED_READY_CARDS))('%s gets an owner wait only where the route table sends it to the owner', (_, reviewed) => {
    const db = bus()
    placed(db, { card: reviewed.card, state: 'ready', named: 'ready', events: [
      { type: CARD_ADMITTED, payload: { lane: 'lane-a', contour: 'cheap', depends: [], decision: reviewed.decision, admission: `fixture-${reviewed.card}` } },
      { type: REVIEW_RECORDED, payload: { head: HEAD, verdict: reviewed.verdict } },
    ] })
    const lines = detector(db).step()

    expect(alarmsOf(db, reviewed.card)).toHaveLength(1)
    if (reviewed.routed === null) {
      expect(waitsOf(db, reviewed.card)).toEqual([expect.stringContaining('dead end in state ready')])
      expect(lines[0]).not.toContain('the route table sends it')
      return
    }
    expect(waitsOf(db, reviewed.card)).toEqual([])
    expect(lines[0]).toContain(brokenRouteLine(reviewed.routed))
  })
})

describe('a fixture card in each dead-end shape raises the dead-end alarm', () => {
  it.each(Object.entries(DEAD_END_SHAPES))('%s raises board.alarm "dead end: …", and an owner wait naming the state only where the route table sends it to the owner', (_, shape) => {
    const db = bus()
    placed(db, shape)
    const lines = detector(db).step()
    expect(lines).toHaveLength(1)
    const [alarm] = alarmsOf(db, shape.card)
    expect(alarm).toMatch(/^dead end: /)
    expect(alarm).toContain(`card #${shape.card} is ${shape.named}`)
    expect(alarm).toContain(`last event ${shape.events.at(-1)!.type}`)
    expect(alarm).toContain(shape.selectedBy === undefined ? `no node's queue candidates select #${shape.card} as a ${shape.named} card` : `the candidates of ${shape.selectedBy} select #${shape.card} as a ${shape.named} card, and none of them holds a live or queued task for it`)
    const waits = waitsOf(db, shape.card)
    if (shape.routed !== undefined) {
      expect(waits).toEqual([])
      expect(lines[0]).toContain(brokenRouteLine(shape.routed))
      return
    }
    expect(waits).toHaveLength(1)
    expect(waits[0]).toContain(`dead end in state ${shape.named}`)
  })

  it('a card some node selects with no task to show for it names those nodes in the alarm', () => {
    const db = bus()
    placed(db, DEAD_END_SHAPES['ghost session']!)
    new DeadEnds(db, () => PAST_THE_ROUND, { selecting: () => ['launch'], events: deadEndEvents(db), relaunchesOnItsAnswer }).step()
    expect(alarmsOf(db, 2020)[0]).toContain('the candidates of launch select #2020 as a running card, and none of them holds a live or queued task for it')
  })
})

function taskKeysOfAlarms(db: DatabaseSync, card: number): (string | null)[] {
  return (db.prepare(`SELECT json_extract(payload, '$.task_key') AS key FROM events WHERE type = '${BOARD_ALARM}' AND card_id = ? AND actor = '${DEAD_END_ACTOR}'`).all(card) as { key: string | null }[]).map(row => row.key)
}

function enqueued(db: DatabaseSync, card: number, queue: string, key: string): void {
  appendEvent(db, { ts: LAST_EVENT_AT, type: TASK_ENQUEUED, actor: 'netwatch', cardId: card, pr: null, head: null, dedupeKey: `fixture:enqueued:${key}`, payload: { task_key: key, queue }, legacy: false })
}

function requeued(db: DatabaseSync, card: number, queue: string, key: string): void {
  appendEvent(db, { ts: LAST_EVENT_AT, type: TASK_REQUEUED, actor: 'reducer', cardId: card, pr: null, head: null, dedupeKey: `fixture:requeued:${key}`, payload: { task_key: key, queue }, legacy: false })
}

function windowRequeue(db: DatabaseSync, key: string): number {
  appendEvent(db, { ts: PAST_THE_ROUND.toISOString(), type: WINDOW_REQUEST, actor: 'owner', cardId: null, pr: null, head: null, dedupeKey: `fixture:requeue:${key}`, payload: { kind: 'requeue', task_key: key }, legacy: false })
  return Number((db.prepare('SELECT max(id) AS id FROM events').get() as { id: number }).id)
}

function requestContext(db: DatabaseSync): RequestContext {
  const tools = { causeHolds: () => null } as unknown as RequestTools
  return new RequestContext(db, () => PAST_THE_ROUND, tools, 'owner', () => null, 'repository', {} as GitHub, WINDOW_REQUEST_BUS)
}

describe('a dead-end alarm names the task key a window requeue looks up', () => {
  const shape = DEAD_END_SHAPES['owner stop missing answer sessions']!

  it('a dead-end board.alarm on a card with a task carries that task\'s task_key, and requeue for that key is not refused', () => {
    const db = bus()
    enqueued(db, shape.card, 'launch', `launch:${shape.card}`)
    enqueued(db, shape.card, 'answer', `answer:${shape.card}`)
    placed(db, shape)
    db.prepare('INSERT INTO tasks (task_key, queue, card_id, pr, head, state, event_id) VALUES (?, ?, ?, NULL, NULL, ?, 1)').run(`answer:${shape.card}`, 'answer', shape.card, 'failed')
    const request = windowRequeue(db, `answer:${shape.card}`)
    expect(requeue(requestContext(db), request, { task_key: `answer:${shape.card}` }).why).toBe(`no ${BOARD_ALARM} names answer:${shape.card}`)
    expect(detector(db).step()).toHaveLength(1)
    expect(taskKeysOfAlarms(db, shape.card)).toEqual([`answer:${shape.card}`])
    expect(requeue(requestContext(db), request, { task_key: `answer:${shape.card}` }).why).not.toMatch(/no board\.alarm names/)
  })

  it('a task requeued after another was enqueued is the latest task the alarm names', () => {
    const db = bus()
    enqueued(db, shape.card, 'answer', `answer:${shape.card}`)
    requeued(db, shape.card, 'launch', `launch:${shape.card}`)
    placed(db, shape)
    expect(detector(db).step()).toHaveLength(1)
    expect(taskKeysOfAlarms(db, shape.card)).toEqual([`launch:${shape.card}`])
  })

  it('a card with no task keeps the alarm without a task_key', () => {
    const db = bus()
    placed(db, shape)
    expect(detector(db).step()).toHaveLength(1)
    expect(taskKeysOfAlarms(db, shape.card)).toEqual([null])
  })
})

const ROUND_MS = UNMEASURED_ROUND_MINUTES * 60_000

function reduced(db: DatabaseSync): void {
  reduce(db, 'pending', busProjections())
}

function ticksPastTheRound(db: DatabaseSync, rounds: number): string[] {
  return Array.from({ length: rounds }, (_, round) => {
    const lines = detector(db, new Date(PAST_THE_ROUND.getTime() + round * 2 * ROUND_MS)).step()
    reduced(db)
    return lines
  }).flat()
}

function holdEvent(db: DatabaseSync, card: number, type: typeof CARD_HELD | typeof CARD_RELEASED, key: string, payload: Record<string, unknown>): void {
  appendEvent(db, { ts: LAST_EVENT_AT, type, actor: 'worker:window:s771', cardId: card, pr: null, head: null, dedupeKey: `fixture:${type}:${card}:${key}`, payload, legacy: false })
  db.prepare('UPDATE cards SET event_id = (SELECT max(id) FROM events) WHERE card_id = ?').run(card)
}

interface WindowBench {
  ownerAnswers: (card: number, words: string) => string
  release: (card: number) => RequestOutcome
}

function rejectionsOf(db: DatabaseSync, card: number): unknown[] {
  return (db.prepare(`SELECT payload FROM events WHERE type = '${REJECTED}' AND card_id = ?`).all(card) as { payload: string }[]).map(row => JSON.parse(row.payload) as unknown)
}

function windowOf(db: DatabaseSync): WindowBench {
  const channel = mkdtempSync(path.join(tmpdir(), 'dead-ends-owner-'))
  channels.push(channel)
  const clock = (): Date => new Date(LAST_EVENT_AT)
  const requests = new WindowRequests(db, clock, { causeHolds: () => null, closeDropped: () => [] } as unknown as RequestTools, WINDOW_REQUEST_BUS, channel, () => null, 'repository', {} as GitHub)
  const run = (request: Record<string, unknown>): RequestOutcome => {
    const id = requestFromWindow(WINDOW_REQUEST_BUS, db, LAST_EVENT_AT, 'dead-ends', request)
    const outcome = requests.run().find(each => each.request === id)!
    reduced(db)
    return outcome
  }
  return {
    ownerAnswers: (card, words) => {
      const opened = run({ kind: 'owner.wait', need: 'decision', text: `release #${card}?`, card })
      const wait = /Q\d+/.exec(opened.detail)![0]
      sayToOwnerChannel(channel, `${wait}: ${words}`, clock())
      expect(run({ kind: 'owner.wait.close', id: wait, from: ANSWER_SOURCE })).toMatchObject({ kind: 'done' })
      return wait
    },
    release: card => run({ kind: 'release', card }),
  }
}

describe('a stopped card the window holds, or one already raised, gets no new owner wait', () => {
  const FAULT_STOP: DeadEndShape = { card: 2172, state: 'stopped', events: [{ type: CARD_STOPPED, payload: { reason: QUESTION_AGENT } }], named: `stopped (${QUESTION_AGENT})` }

  it('a held stopped card is not a dead end', () => {
    const db = bus()
    placed(db, FAULT_STOP)
    holdEvent(db, FAULT_STOP.card, CARD_HELD, 'hold', { reason: 'waits for #2177', request: 1 })
    expect(detector(db).step()).toEqual([])
    expect(alarmsOf(db, FAULT_STOP.card)).toEqual([])
    expect(waitsOf(db, FAULT_STOP.card)).toEqual([])
  })

  it('a released stopped card with no task is a dead end again', () => {
    const db = bus()
    placed(db, FAULT_STOP)
    holdEvent(db, FAULT_STOP.card, CARD_HELD, 'hold', { reason: 'waits for #2177', request: 1 })
    holdEvent(db, FAULT_STOP.card, CARD_RELEASED, 'release', { request: 2 })
    const lines = detector(db).step()
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain(brokenRouteLine('answer'))
    expect(waitsOf(db, FAULT_STOP.card)).toEqual([])
    expect(alarmsOf(db, FAULT_STOP.card)[0]).toContain(`last event ${CARD_RELEASED}`)
  })

  it('a stopped card the route table sends to the answer node raises one alarm and no owner wait over several round times', () => {
    const db = bus()
    placed(db, FAULT_STOP)
    reduced(db)
    expect(ticksPastTheRound(db, 5)).toHaveLength(1)
    expect(waitsOf(db, FAULT_STOP.card)).toEqual([])
    expect(alarmsOf(db, FAULT_STOP.card)).toHaveLength(1)
  })

  it('an owner answer whose action is a release by the window raises no dead end', () => {
    const db = bus()
    placed(db, FAULT_STOP)
    const window = windowOf(db)
    window.ownerAnswers(FAULT_STOP.card, 'release it')
    expect(window.release(FAULT_STOP.card)).toMatchObject({ kind: 'done' })
    reduced(db)

    expect(ticksPastTheRound(db, 3)).toEqual([])
    expect(alarmsOf(db, FAULT_STOP.card)).toEqual([])
    expect(waitsOf(db, FAULT_STOP.card)).toEqual([])
  })

  it('a window release after the card moved on from an earlier owner answer is a dead end again', () => {
    const db = bus()
    placed(db, FAULT_STOP)
    const window = windowOf(db)
    window.ownerAnswers(FAULT_STOP.card, 'release it')
    appendEvent(db, { ts: LAST_EVENT_AT, type: CARD_STOPPED, actor: 'netwatch', cardId: FAULT_STOP.card, pr: null, head: null, dedupeKey: 'fixture:moved-on', payload: { reason: QUESTION_AGENT }, legacy: false })
    reduced(db)
    expect(rejectionsOf(db, FAULT_STOP.card)).toEqual([])
    expect(window.release(FAULT_STOP.card)).toMatchObject({ kind: 'done' })
    reduced(db)

    expect(ticksPastTheRound(db, 1)).toHaveLength(1)
    expect(alarmsOf(db, FAULT_STOP.card)).toHaveLength(1)
  })

  it('a card stopped again after an answered window release is a dead end again', () => {
    const db = bus()
    placed(db, FAULT_STOP)
    const window = windowOf(db)
    window.ownerAnswers(FAULT_STOP.card, 'release it')
    expect(window.release(FAULT_STOP.card)).toMatchObject({ kind: 'done' })
    appendEvent(db, { ts: LAST_EVENT_AT, type: CARD_STOPPED, actor: 'netwatch', cardId: FAULT_STOP.card, pr: null, head: null, dedupeKey: 'fixture:stopped-after-release', payload: { reason: QUESTION_AGENT }, legacy: false })
    reduced(db)

    expect(ticksPastTheRound(db, 1)).toHaveLength(1)
    expect(alarmsOf(db, FAULT_STOP.card)).toEqual([expect.stringContaining(`last event ${CARD_STOPPED}`)])
  })

  it('a window release that follows an answer to a wait on another card is a dead end', () => {
    const db = bus()
    placed(db, FAULT_STOP)
    const window = windowOf(db)
    window.ownerAnswers(FAULT_STOP.card + 1, 'release it')
    expect(window.release(FAULT_STOP.card)).toMatchObject({ kind: 'done' })
    reduced(db)

    expect(ticksPastTheRound(db, 1).filter(line => line.includes(`#${FAULT_STOP.card} `))).toHaveLength(1)
    expect(alarmsOf(db, FAULT_STOP.card)).toEqual([expect.stringMatching(/^dead end: card #2172 is stopped/)])
  })

  it('a dead end whose route an in-force decision already gives raises its alarm and opens no owner wait', () => {
    const db = bus()
    placed(db, FAULT_STOP)
    const lines = new DeadEnds(db, () => PAST_THE_ROUND, { ...deadEndParts(db), events: { ...deadEndEvents(db), routedByADecision: card => card === FAULT_STOP.card } }).step()

    expect(lines).toEqual([expect.not.stringMatching(/; owner wait Q\d+$/)])
    expect(alarmsOf(db, FAULT_STOP.card)).toHaveLength(1)
    expect(waitsOf(db, FAULT_STOP.card)).toEqual([])
  })

  it('a held stopped card gets no wait over several round times', () => {
    const db = bus()
    placed(db, FAULT_STOP)
    holdEvent(db, FAULT_STOP.card, CARD_HELD, 'hold', { reason: 'waits for #2177', request: 1 })
    reduced(db)
    expect(ticksPastTheRound(db, 5)).toEqual([])
    expect(waitsOf(db, FAULT_STOP.card)).toEqual([])
  })
})

describe('an owner-answered stop with no pull request is admitted again instead of raised', () => {
  const ANSWERED: DeadEndShape = { card: 2551, state: 'stopped', events: [{ type: CARD_STOPPED, payload: { reason: QUESTION_OWNER } }], named: `stopped (${QUESTION_OWNER})` }

  function admitted(db: DatabaseSync, card: number): void {
    appendEvent(db, { ts: LAST_EVENT_AT, type: CARD_ADMITTED, actor: 'policy', cardId: card, pr: null, head: null, dedupeKey: `fixture:admitted:${card}`, payload: { lane: 'lane-a', contour: 'cheap', depends: [], admission: `fixture-${card}` }, legacy: false })
  }

  function readmissionsOf(db: DatabaseSync, card: number): string[] {
    return (db.prepare(`SELECT json_extract(payload, '$.admission') AS admission FROM events WHERE type = '${CARD_ADMITTED}' AND card_id = ? AND dedupe_key LIKE '${CARD_ADMITTED}:${ANSWERED_ADMISSION}:%'`).all(card) as { admission: string }[]).map(row => row.admission)
  }

  it('the owner answer of a stop with no open pull request readmits the card once and raises no dead end', () => {
    const db = bus()
    admitted(db, ANSWERED.card)
    placed(db, ANSWERED)
    windowOf(db).ownerAnswers(ANSWERED.card, 'go on with the narrower scope')

    expect(detector(db).step()).toEqual([expect.stringContaining(`${CARD_ADMITTED} #${ANSWERED.card}`)])
    expect(readmissionsOf(db, ANSWERED.card)).toEqual([expect.stringMatching(new RegExp(`^${ANSWERED_ADMISSION}:\\d+$`))])
    reduced(db)
    expect(db.prepare('SELECT state FROM cards WHERE card_id = ?').get(ANSWERED.card)).toEqual({ state: 'queued' })
    expect(detector(db).step()).toEqual([])
    expect(alarmsOf(db, ANSWERED.card)).toEqual([])
  })

  it('an unanswered stop with no pull request is not readmitted', () => {
    const db = bus()
    admitted(db, ANSWERED.card)
    placed(db, ANSWERED)
    detector(db).step()
    expect(readmissionsOf(db, ANSWERED.card)).toEqual([])
  })

  it('the live supervisor parts carry the route, so the composed detector readmits', () => {
    const parts = COMPOSITION.slice(COMPOSITION.indexOf('export function deadEndParts('))
    expect(COMPOSITION).toContain('import { relaunchesOnItsAnswer } from \'../nodes/answer/answered-stop-route.js\'')
    expect(parts).toMatch(/^.*\n {2}return \{ .*, events: deadEndEvents\(db\), relaunchesOnItsAnswer \}\n\}/)
    expect(deadEndParts(bus()).relaunchesOnItsAnswer).toBe(relaunchesOnItsAnswer)
  })

  it('a wait the bus closed after the stop is no owner answer and readmits nothing', () => {
    const db = bus()
    admitted(db, ANSWERED.card)
    placed(db, ANSWERED)
    const wait = openOwnerWait(db, LAST_EVENT_AT, 'netwatch', { need: 'decision', text: 'route?', card: ANSWERED.card })
    appendEvent(db, { ts: LAST_EVENT_AT, type: OWNER_WAIT_CLOSED, actor: 'reducer', cardId: ANSWERED.card, pr: null, head: null, dedupeKey: `fixture:bus-closed:${wait}`, payload: { id: wait, answer: 'the card ended' }, legacy: false })
    reduced(db)
    detector(db).step()
    expect(readmissionsOf(db, ANSWERED.card)).toEqual([])
  })

  it('an owner answer to a wait opened before the stop readmits nothing', () => {
    const db = bus()
    admitted(db, ANSWERED.card)
    windowOf(db).ownerAnswers(ANSWERED.card, 'go on')
    placed(db, ANSWERED)
    detector(db).step()
    expect(readmissionsOf(db, ANSWERED.card)).toEqual([])
  })

  it('a card turn after the stop takes the route away even when a later wait is answered', () => {
    const db = bus()
    admitted(db, ANSWERED.card)
    placed(db, ANSWERED)
    appendEvent(db, { ts: LAST_EVENT_AT, type: CARD_STARTED, actor: 'worker:launch:launch-1', cardId: ANSWERED.card, pr: null, head: null, dedupeKey: `fixture:started-after-stop:${ANSWERED.card}`, payload: { session: 'after-the-stop' }, legacy: false })
    windowOf(db).ownerAnswers(ANSWERED.card, 'go on')
    detector(db).step()
    expect(readmissionsOf(db, ANSWERED.card)).toEqual([])
  })

  it('an answered stop on an open pull request keeps the answer route and is not readmitted', () => {
    const db = bus()
    admitted(db, ANSWERED.card)
    placed(db, ANSWERED)
    windowOf(db).ownerAnswers(ANSWERED.card, 'go on')
    db.prepare('INSERT INTO prs (pr, card_id, state, event_id) VALUES (?, ?, ?, 1)').run(4243, ANSWERED.card, 'open')
    detector(db).step()
    expect(readmissionsOf(db, ANSWERED.card)).toEqual([])
  })
})

describe('a card with a live or queued task, an owner wait or a merge raises no dead-end alarm', () => {
  const shape = DEAD_END_SHAPES['red CI with no move']!

  it('a card with a queued or a leased task is held by its node', () => {
    for (const state of ['queued', 'leased']) {
      const db = bus()
      placed(db, shape)
      db.prepare('INSERT INTO tasks (task_key, queue, card_id, pr, head, state, event_id) VALUES (?, ?, ?, NULL, NULL, ?, 1)').run(`answer:${shape.card}`, 'answer', shape.card, state)
      expect(detector(db).step()).toEqual([])
      expect(alarmsOf(db, shape.card)).toEqual([])
    }
  })

  it('a card with an open owner wait is held by the owner', () => {
    const db = bus()
    placed(db, shape)
    openOwnerWait(db, LAST_EVENT_AT, 'netwatch', { need: 'decision', text: 'route?', card: shape.card })
    expect(detector(db).step()).toEqual([])
  })

  it('a merged card, by its state or by its pull request, is no dead end', () => {
    const byState = bus()
    placed(byState, { ...shape, state: 'merged' })
    expect(detector(byState).step()).toEqual([])
    const byPr = bus()
    placed(byPr, shape)
    byPr.prepare('INSERT INTO prs (pr, card_id, state, event_id) VALUES (?, ?, ?, 1)').run(4242, shape.card, 'merged')
    expect(detector(byPr).step()).toEqual([])
  })

  it('a card idle for less than its round time is no dead end yet', () => {
    const db = bus()
    placed(db, shape)
    expect(detector(db, WITHIN_THE_ROUND).step()).toEqual([])
  })

  it('a dead end is raised once, not on every tick', () => {
    const db = bus()
    placed(db, shape)
    const ends = detector(db)
    expect(ends.step()).toHaveLength(1)
    expect(ends.step()).toEqual([])
    expect(detector(db, new Date(PAST_THE_ROUND.getTime() + 3_600_000)).step()).toEqual([])
    expect(alarmsOf(db, shape.card)).toHaveLength(1)
    expect(waitsOf(db, shape.card)).toEqual([])
  })
})
