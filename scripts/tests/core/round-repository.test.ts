import type { DatabaseSync as Connection } from 'node:sqlite'
import type { EventType } from '../../core/events/events.js'
import type { BusEventDraft } from '../../core/ports/bus-contract.js'
import type { RoundRepository } from '../../core/repositories/round-repository.js'
import type { QueuedTask } from '../bus/bus-fake.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { ANSWER_STEP, BOARD_ALARM, CARD_ADMITTED, CARD_ANSWERED, CARD_CLOSED, CARD_RELEASED, CARD_SESSION_ENDED, CARD_STARTED, GATE_RUN, PR_OBSERVED, PR_OPENED, REVIEW_RECORDED, SESSION_HEARTBEAT, TASK_RELEASED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { cardsNobodyHoldsOn } from '../../core/pr/cards-nobody-holds.js'
import { mergedCards } from '../../core/pr/pr-readings.js'
import { roundReadsAt, roundRepositoryOf } from '../../core/repositories/round-repository.js'
import { cardDecisionCommand } from '../../policy/shards.js'
import { deadEndWaitAsk } from '../../supervisor/dead-ends.js'
import { busOnFakeStore, deadEndEventsOnFakeStore, keyOf, leaseHolderReadsOnFakeStore, openOwnerWaitOnFakeStore } from '../bus/bus-fake.js'
import { cardBusOnTheFake, mergeBench, projectionsOnTheFake, roundsOnTheFake, stalledRoundsOnTheFake } from '../bus/merge-bench.js'
import { decisionsInForceAt } from '../bus/rules-on.js'

const { appendEvent, leaseQueued, openBus, queueTask, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const CARD = 3165
const OTHER = 3166
const PR = 4165
const HEAD = 'a'.repeat(40)
const SESSION = 'session-of-the-round'
const TREE = '/trees/3165'
const AT = '2026-12-25T10:00:00.000Z'
const ACTOR = 'worker:launch:node-1'

const benches: MergeBench[] = []

afterEach(() => {
  for (const bench of benches.splice(0))
    bench.close()
})

function opened(): Connection {
  const bench = mergeBench()
  benches.push(bench)
  return bench.db
}

let sequence = 0

function draft(type: EventType, card: number, payload: Record<string, unknown>, at: Partial<Pick<BusEventDraft, 'pr' | 'head'>> = {}): BusEventDraft {
  sequence += 1
  return { ts: AT, type, actor: ACTOR, cardId: card, pr: null, head: null, dedupeKey: `${type}:round-repository-${sequence}`, payload, legacy: false, ...at }
}

function put(db: Connection, ...event: Parameters<typeof draft>): number {
  expect(appendEvent(db, draft(...event))).toBe(true)
  return Number((db.prepare('SELECT max(id) AS id FROM events').get() as { id: number }).id)
}

function admission(card: number, mark: string): Record<string, unknown> {
  const text = `card: #${card} ${mark} [implement/construct/M/cheap/auto] · depends — · blocks —\n\nA round.\n`
  return { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: mark, text, textSha: textSha(text) }
}

function repositoryOn(db: Connection): RoundRepository {
  return deadEndEventsOnFakeStore(Rejection, db, {
    roundsOf: roundRepositoryOf,
    cardsOf: cardBusOnTheFake,
    holdsOf: cardBusOnTheFake,
    mergedCards,
    decisionsAt: decisionsInForceAt,
    openOwnerWait: openOwnerWaitOnFakeStore(Rejection),
    nobodyHolds: (at, heldElsewhere, ignoredActor) => cardsNobodyHoldsOn(cardBusOnTheFake(at), heldElsewhere, ignoredActor),
  }).rounds
}

function handsOutNoConnection(repository: object, db: Connection): void {
  expect(Object.values(repository)).not.toContain(db)
  expect(Object.values(repository).every(member => typeof member === 'function')).toBe(true)
}

describe('the round repository', () => {
  it('the round repository answers the samples of a round without handing out the connection', () => {
    const db = opened()
    const rounds = repositoryOn(db)
    const before = put(db, CARD_ANSWERED, CARD, { minutes: 5, session: SESSION })
    put(db, CARD_ADMITTED, CARD, admission(CARD, 'first'))
    put(db, CARD_ADMITTED, CARD, admission(CARD, 'latest'))
    put(db, CARD_ANSWERED, CARD, { minutes: 12, session: SESSION })
    put(db, REVIEW_RECORDED, CARD, { verdict: 'pass', review_ms: 60_000 }, { pr: PR, head: HEAD })
    put(db, ANSWER_STEP, CARD, { step: 'gate', seconds: 30 })
    put(db, CARD_STARTED, CARD, { session: SESSION, worktree: TREE, pid: 7, pgid: 7 })
    put(db, SESSION_HEARTBEAT, CARD, { session: SESSION, step: 'launch' })
    put(db, CARD_SESSION_ENDED, CARD, { session: SESSION, stopped: false, detail: 'it ended' })

    const read = rounds.measuredFrom(before + 1)
    expect(read.admitted.map(event => event.fields.text)).toEqual([expect.stringContaining(' latest ')])
    expect(read.answered.map(event => event.fields.minutes)).toEqual([12])
    expect(read.reviewed.map(event => event.fields.review_ms)).toEqual([60_000])
    expect(read.steps.map(event => event.fields.seconds)).toEqual([30])
    expect(read.starts.map(event => event.fields)).toEqual([{ session: SESSION, pid: 7 }])
    expect(read.beats.map(event => event.fields.session)).toEqual([SESSION])
    expect(read.ends.map(event => event.fields.session)).toEqual([SESSION])
    handsOutNoConnection(rounds, db)
    handsOutNoConnection(roundsOnTheFake(db), db)
    handsOutNoConnection(stalledRoundsOnTheFake(db), db)
  })

  it('the running session, the gate runs, the pushes and the releases are those of the asked card', () => {
    const db = opened()
    const rounds = roundsOnTheFake(db)
    expect(rounds.sessionOfCard(CARD)).toEqual({ start: null, beats: [] })
    put(db, CARD_STARTED, CARD, { session: 'earlier', worktree: '/trees/earlier' })
    const start = put(db, CARD_STARTED, CARD, { session: SESSION, worktree: TREE })
    for (const card of [CARD, OTHER]) {
      put(db, SESSION_HEARTBEAT, card, { session: `${SESSION}-${card}`, step: 'answer' })
      put(db, GATE_RUN, card, { source: 'gate', mode: 'layered', reason: 'closure', seconds: card, round: 'r', moduleFiles: false, tests: 1 }, { head: HEAD })
      put(db, CARD_RELEASED, card, { reason: 'the window released it' })
    }
    const observed = put(db, PR_OBSERVED, CARD, { state: 'open' }, { pr: PR, head: HEAD })
    const pushed = put(db, PR_OPENED, CARD, { pr: PR }, { pr: PR, head: HEAD })
    put(db, CARD_CLOSED, OTHER, { reason: 'closed' })

    expect(rounds.sessionOfCard(CARD).start?.fields).toEqual({ session: SESSION, worktree: TREE })
    expect(rounds.sessionOfCard(CARD).beats.map(beat => beat.fields.session)).toEqual([`${SESSION}-${CARD}`])
    expect(rounds.gateRunsOfCard(CARD).map(run => run.fields.seconds)).toEqual([CARD])
    expect(rounds.pushesOfCardFrom(CARD, start).map(push => push.id)).toEqual([observed, pushed])
    expect(rounds.pushesOfCardFrom(CARD, observed + 1).map(push => push.id)).toEqual([pushed])
    expect(rounds.releasesOfCardFrom(CARD, start)).toHaveLength(1)
    expect(rounds.releasesOfCardFrom(CARD, observed)).toEqual([])
    const { starts, ends } = rounds.lastStartsAndEnds()
    expect(starts.map(each => each.id)).toEqual([start])
    expect(ends.map(each => each.card)).toEqual([OTHER])
  })

  it('an alarm is appended once under its key and is read back by its id and by its card', () => {
    const rounds = repositoryOn(opened())
    const alarm = draft(BOARD_ALARM, CARD, { reason: 'the card stands still' })
    expect(rounds.inTransaction(() => rounds.append(alarm))).toBe(true)
    expect(rounds.append(alarm)).toBe(false)

    const [raised, ...more] = rounds.ofCard(CARD, { types: [BOARD_ALARM] })
    expect(more).toEqual([])
    expect(rounds.byId(raised!.id)?.data).toEqual({ reason: 'the card stands still' })
    expect(rounds.events({ types: [BOARD_ALARM], card: OTHER })).toEqual([])
    expect(rounds.byId(raised!.id + 1000)).toBeNull()
  })

  it('a wait opened through the repository holds its card, and the pull request is the open one of the card', () => {
    const db = opened()
    const rounds = repositoryOn(db)
    const insert = db.prepare('INSERT INTO prs (pr, card_id, head, state, event_id) VALUES (?, ?, ?, ?, 1)')
    insert.run(PR, CARD, HEAD, 'open')
    insert.run(PR + 1, OTHER, HEAD, 'merged')
    expect(rounds.openPrOfCard(CARD)).toBe(PR)
    expect(rounds.openPrOfCard(OTHER)).toBeNull()

    const ask = { ...deadEndWaitAsk(CARD, null, 'the card is at a dead end', cardDecisionCommand(CARD)), lift: { on: ['decision'] as const } }
    expect(rounds.liftHeldAtOpen(ask)).toBeNull()
    const wait = rounds.openOwnerWait(AT, ACTOR, ask)
    expect(rounds.closedWaitIds()).not.toContain(wait)
    expect(rounds.cardsUnderOpenWaits().behind).toBe(true)
    reduce(db, 'pending', projectionsOnTheFake())
    expect(rounds.cardsUnderOpenWaits()).toEqual({ cards: [CARD], behind: false })
  })

  it('only the leased tasks of the asked queues are answered, and a released one is queued again', () => {
    const db = opened()
    const rounds = stalledRoundsOnTheFake(db)
    const leased: QueuedTask = { queue: 'launch', cardId: CARD, generation: 'g1' }
    const queued: QueuedTask = { queue: 'launch', cardId: OTHER, generation: 'g1' }
    queueTask(db, AT, leased)
    queueTask(db, AT, queued)
    const lease = leaseQueued(db, AT, keyOf(leased), ACTOR)!
    put(db, SESSION_HEARTBEAT, CARD, { task_key: lease.taskKey, lease_gen: lease.leaseGen, session: SESSION })

    expect(rounds.leasedTasksOf(['launch']).map(task => task.task_key)).toEqual([lease.taskKey])
    expect(rounds.leasedTasksOf(['review'])).toEqual([])
    expect(rounds.beats({ types: [SESSION_HEARTBEAT] }).map(beat => beat.data?.session)).toEqual([SESSION])
    const repository = repositoryOn(db)
    expect(repository.tasksOfCard(CARD).map(task => repository.isLeased(task))).toEqual([true])
    expect(repository.tasksOfCard(OTHER).map(task => repository.isLeased(task))).toEqual([false])

    rounds.releaseTask(AT, lease, 'the session stalled', [draft(CARD_SESSION_ENDED, CARD, { session: SESSION, stopped: true, detail: 'gone' })])
    expect(rounds.leasedTasksOf(['launch'])).toEqual([])
    expect(rounds.events({ card: CARD, types: [CARD_SESSION_ENDED, TASK_RELEASED] }).map(event => event.type).sort()).toEqual([CARD_SESSION_ENDED, TASK_RELEASED].sort())
  })

  it('rounds opened by the path of the bus close the connection they opened', () => {
    const held: Connection[] = []
    const openReadOnly = (file: string): Connection => {
      const db = openBus(file)
      held.push(db)
      return db
    }
    const rounds = roundReadsAt({ ...leaseHolderReadsOnFakeStore(Rejection), openReadOnly })(':memory:')
    expect(rounds.sessionOfCard(CARD)).toEqual({ start: null, beats: [] })
    handsOutNoConnection(rounds, held[0]!)
    rounds.close()

    expect(held.map(db => db.isOpen)).toEqual([false])
  })
})
