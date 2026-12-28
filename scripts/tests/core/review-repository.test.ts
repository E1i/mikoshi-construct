import type { BusEventDraft } from '../../core/ports/bus-contract.js'
import type { ReviewReadings } from '../../core/repositories/review-repository.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { BOARD_ALARM, BOARD_ALARM_CLEARED, CARD_ADMITTED, CARD_STARTED, REVIEW_RECORDED, ROUND_EXTENDED, SCOPE_WIDENED, SESSION_HEARTBEAT, WITNESS_RECORDED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { busOnFakeStore, keyOf, taskKey } from '../bus/bus-fake.js'
import { mergeBench } from '../bus/merge-bench.js'
import { reviewReaderOnTheFake, reviewReadingsOnTheFake } from '../bus/review-detection.js'

const { leaseQueued, queueTask } = busOnFakeStore(DatabaseSync, Rejection)

const CARD = 7
const OTHER_CARD = 8
const PR = 40
const HEAD = 'a'.repeat(40)
const NEXT_HEAD = 'b'.repeat(40)
const FILER = 'worker:review:tail'
const SOURCE = 'tail'
const opened: MergeBench[] = []

afterEach(() => {
  for (const made of opened.splice(0))
    made.close()
})

interface Bench {
  made: MergeBench
  reviews: ReviewReadings
  record: (type: string, key: string, fields?: Partial<BusEventDraft>) => void
}

function bench(): Bench {
  const made = mergeBench()
  opened.push(made)
  const reviews = reviewReadingsOnTheFake(made.db)
  return {
    made,
    reviews,
    record: (type, key, fields = {}) => {
      expect(reviews.append({ ts: made.clock.now().toISOString(), type, actor: 'worker:intake:window', cardId: CARD, pr: null, head: null, dedupeKey: `${type}:${key}`, payload: {}, legacy: false, ...fields })).toBe(true)
    },
  }
}

function admission(text: string, bodySha: string): Record<string, unknown> {
  return { card: `#${CARD}`, lane: 'lane-a', depends: [], text, textSha: textSha(text), bodySha }
}

function reviewKey(cardBody: string | null): string {
  return taskKey({ queue: 'review', cardId: CARD, pr: PR, head: HEAD, input: { prBody: 'abcdef12', cardBody } })
}

describe('the review repository', () => {
  it('the review repository reads the paths widened on the latest admission only', () => {
    const { reviews, record } = bench()
    expect(reviews.latestAdmissionWithBody(CARD)).toBeNull()
    expect(reviews.widenedOnTheLatestAdmission(CARD)).toEqual([])

    record(CARD_ADMITTED, 'first', { payload: admission('the first text', 'body-1') })
    const first = reviews.latestAdmissionWithBody(CARD)
    record(SCOPE_WIDENED, 'first', { payload: { paths: ['src/old.ts'], admission: first } })
    expect(reviews.widenedOnTheLatestAdmission(CARD)).toEqual(['src/old.ts'])

    record(CARD_ADMITTED, 'second', { payload: admission('the second text', 'body-2') })
    const second = reviews.latestAdmissionWithBody(CARD)
    expect(second).toBeGreaterThan(first!)
    expect(reviews.widenedOnTheLatestAdmission(CARD)).toEqual([])

    record(SCOPE_WIDENED, 'second', { payload: { paths: ['src/new.ts', 7], admission: second } })
    record(SCOPE_WIDENED, 'other', { cardId: OTHER_CARD, payload: { paths: ['src/foreign.ts'], admission: second } })
    record(CARD_ADMITTED, 'bodiless', { payload: { card: `#${CARD}`, depends: [] } })
    expect(reviews.widenedOnTheLatestAdmission(CARD)).toEqual(['src/new.ts'])
  })

  it('a witness is green on a head by its latest record there and by the body the key names', () => {
    const { reviews, record } = bench()
    const lease = { taskKey: reviewKey('ca4db0d01'), cardId: CARD, head: HEAD }
    expect(reviews.witnessGreenOnHead(lease)).toBe(false)

    record(WITNESS_RECORDED, 'green', { pr: PR, head: HEAD, payload: { verdict: 'green', cardBody: 'ca4db0d01' } })
    expect(reviews.witnessGreenOnHead(lease)).toBe(true)
    expect(reviews.witnessGreenOnHead({ ...lease, head: NEXT_HEAD })).toBe(false)
    expect(reviews.witnessGreenOnHead({ ...lease, head: null })).toBe(false)
    expect(reviews.witnessGreenOnHead({ ...lease, taskKey: reviewKey('ca4db0d02') })).toBe(false)
    expect(reviews.witnessGreenOnHead({ ...lease, taskKey: reviewKey(null) })).toBe(true)

    record(WITNESS_RECORDED, 'red', { pr: PR, head: HEAD, payload: { verdict: 'red', cardBody: 'ca4db0d01' } })
    expect(reviews.witnessGreenOnHead(lease)).toBe(false)
  })

  it('the body of a card by its key is the admitted text the key names, or none when that text is not whole', () => {
    const { reviews, record } = bench()
    record(CARD_ADMITTED, 'first', { payload: admission('the first text', 'ca4db0d01') })
    record(CARD_ADMITTED, 'second', { payload: admission('the second text', 'ca4db0d02') })
    record(CARD_ADMITTED, 'broken', { payload: { ...admission('the third text', 'ca4db0d03'), textSha: textSha('another text') } })

    expect(reviews.bodyOfKey({ taskKey: reviewKey('ca4db0d01'), cardId: CARD }, 'held')).toBe('the first text')
    expect(reviews.bodyOfKey({ taskKey: reviewKey('ca4db0d03'), cardId: CARD }, 'held')).toBeNull()
    expect(reviews.bodyOfKey({ taskKey: reviewKey('ca4db0d04'), cardId: CARD }, 'held')).toBeNull()
    expect(reviews.bodyOfKey({ taskKey: reviewKey(null), cardId: CARD }, 'held')).toBe('held')
  })

  it('the unstarted cards are the ones one actor filed from one source for one parent, in the order of their numbers', () => {
    const { reviews, record } = bench()
    const filed = (card: number, fields: Record<string, unknown> = {}, actor = FILER): void => record(CARD_ADMITTED, `filed-${card}`, { cardId: card, actor, payload: { source: SOURCE, depends: [CARD], bodySha: `body-${card}`, ...fields } })
    filed(23)
    filed(21)
    filed(22)
    filed(24, { source: 'by-hand' })
    filed(25, { depends: [OTHER_CARD, CARD] })
    filed(26, {}, 'worker:intake:window')
    record(CARD_STARTED, '22', { cardId: 22 })

    expect(reviews.unstartedCardsFiledBy({ actor: FILER, source: SOURCE, parent: CARD })).toEqual([{ card: 21, bodySha: 'body-21' }, { card: 23, bodySha: 'body-23' }])
  })

  it('the sessions under live leases are the ones that beat on the lease held now', () => {
    const { made, reviews, record } = bench()
    const task = { queue: 'review' as const, cardId: CARD, pr: PR, head: HEAD }
    const beat = (session: string, taskKeyOfBeat: string, leaseGen: number): void => record(SESSION_HEARTBEAT, `${CARD}:${session}`, { payload: { session, task_key: taskKeyOfBeat, lease_gen: leaseGen } })
    queueTask(made.db, made.clock.now().toISOString(), task)
    beat('before-the-lease', keyOf(task), 1)
    expect([...reviews.sessionsUnderLiveLeases()]).toEqual([])

    const lease = leaseQueued(made.db, made.clock.now().toISOString(), keyOf(task), 'worker:review:w')!
    beat('live', lease.taskKey, lease.leaseGen)
    beat('of-an-earlier-lease', lease.taskKey, lease.leaseGen + 1)
    beat('of-another-task', 'review:another', lease.leaseGen)
    expect([...reviews.sessionsUnderLiveLeases()].sort()).toEqual(['before-the-lease', 'live'])
  })

  it('the verdicts, the extension and the alarms are read by pull request, card and key', () => {
    const { reviews, record } = bench()
    record(REVIEW_RECORDED, 'first', { pr: PR, head: HEAD, payload: { head: HEAD, verdict: 'changes', findings: ['one'] } })
    record(REVIEW_RECORDED, 'second', { pr: PR, head: NEXT_HEAD, payload: { head: NEXT_HEAD, verdict: 'pass', findings: [] } })
    record(REVIEW_RECORDED, 'other', { pr: PR + 1, head: HEAD, payload: { head: HEAD, verdict: 'pass', findings: [] } })
    expect(reviews.verdictsOn(PR).map(row => row.head)).toEqual([HEAD, NEXT_HEAD])
    expect(reviews.verdictsOn(PR, { newestFirst: true }).map(row => row.head)).toEqual([NEXT_HEAD, HEAD])
    expect(reviews.verdictsOn(PR, { head: HEAD }).map(row => row.dedupe_key)).toEqual([`${REVIEW_RECORDED}:first`])

    expect(reviews.roundExtendedOn(CARD)).toBe(false)
    record(ROUND_EXTENDED, String(CARD))
    expect([reviews.roundExtendedOn(CARD), reviews.roundExtendedOn(OTHER_CARD)]).toEqual([true, false])

    record(BOARD_ALARM, 'mine:1', { cardId: null })
    record(BOARD_ALARM, 'other:1', { cardId: null })
    record(BOARD_ALARM_CLEARED, 'mine:1', { cardId: null })
    expect(reviews.alarmsKeyed(`${BOARD_ALARM}:mine:`).map(row => row.dedupe_key)).toEqual([`${BOARD_ALARM}:mine:1`])
    expect(reviews.alarmsCleared().map(row => row.dedupe_key)).toEqual([`${BOARD_ALARM_CLEARED}:mine:1`])
  })

  it('a reader answers with the absent value when there is no bus and with the reading when there is one', () => {
    const { made, record } = bench()
    record(CARD_ADMITTED, 'first', { payload: admission('the first text', 'body-1') })
    const latest = (reviews: Pick<ReviewReadings, 'latestAdmissionWithBody'>): number | null => reviews.latestAdmissionWithBody(CARD)

    expect(reviewReaderOnTheFake('/nowhere/bus.db')<number | null>(-1, latest)).toBe(-1)
    expect(reviewReaderOnTheFake(made.busPath)<number | null>(-1, latest)).toBeGreaterThan(0)
  })
})
