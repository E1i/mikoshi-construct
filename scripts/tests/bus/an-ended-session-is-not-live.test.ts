import type { MachineReader } from '../../nodes/launch/launch-holds.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { CARD_ADMITTED, CARD_CONTINUED, CARD_SESSION_ENDED, CARD_STARTED, CARD_STOPPED, PR_OBSERVED, SESSION_HEARTBEAT, TASK_COMPLETED, TASK_EXPIRED, TASK_FAILED, TASK_RELEASED, TASK_SUPERSEDED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { layLanes } from '../../nodes/launch/lane-assign.js'
import { launchCandidates } from '../../nodes/launch/launch-candidates.js'
import { cardsBeatingLive, ownerWaitingOverlaps, startHold } from '../../nodes/launch/launch-holds.js'
import { cardDecisionCommand } from '../../policy/shards.js'
import { busOnFakeStore, openOwnerWaitOnFakeStore } from './bus-fake.js'
import { busCardEvents } from './intake-on-fake.js'
import { LAUNCH_BUS, projectionsOnTheFake } from './merge-bench.js'

const { appendEvent, openBus, queueTask, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const openOwnerWait = openOwnerWaitOnFakeStore(Rejection)

const NOW_MS = Date.parse('2026-12-25T09:05:07.000Z')
const MINUTE_MS = 60_000
const LANES = 4
const ACTOR = 'worker:launch:s1'
const HEAD = 'e'.repeat(40)
const CARD = 3157
const PR = 2640
const OVERLAPPING = 3170
const SHARED_PATH = 'scripts/nodes/launch/launch-candidates.ts'
const REVIEW_TASK = `review:${CARD}:${PR}:${HEAD}`
const ANSWER_TASK = `answer:${CARD}:${PR}:${HEAD}`
const FREE_MACHINE: MachineReader = { free: () => LANES, held: () => null, waiting: () => [] }
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

const minutesAgo = (minutes: number): string => new Date(NOW_MS - minutes * MINUTE_MS).toISOString()

function cardText(id: number): string {
  return `card: #${id} card-${id} [implement/netwatch/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-${id}\ntouches: ${SHARED_PATH}\ncontinue: stop\nwho: shift\npriority: p1\n\nDo the thing.\n`
}

interface Beat { session: string, step?: string, task?: string, ago?: number }

class Bench {
  readonly db: DatabaseSync
  private recorded = 0

  constructor() {
    const root = mkdtempSync(path.join(tmpdir(), 'ended-session-'))
    roots.push(root)
    this.db = openBus(path.join(root, 'bus.db'))
  }

  admit(id: number): this {
    const [text, ts] = [cardText(id), minutesAgo(60)]
    busCardEvents(this.db, 's1')({ type: CARD_ADMITTED, cardId: id, ts, dedupeKey: `admit-${id}`, payload: { card: text.split('\n')[0]!.slice('card: '.length), depends: [], decision: 'auto', contour: 'cheap', text, textSha: textSha(text) } })
    layLanes(LAUNCH_BUS.launches(this.db), LANES, ts, ACTOR, id)
    return this.reduced()
  }

  openPr(): this {
    return this.record(PR_OBSERVED, { card_id: CARD, base: 'main', head: HEAD, mergeable: 'clean', ci: 'green', auto_merge: false, draft: false, paths: [SHARED_PATH], pathsTruncated: false }, 30, PR)
  }

  beat({ session, step = 'session', task, ago = 1 }: Beat): this {
    return this.record(SESSION_HEARTBEAT, { step, session, ...(task === undefined ? {} : { task_key: task, lease_gen: 1 }) }, ago)
  }

  record(type: string, payload: Record<string, unknown>, ago = 0, pr: number | null = null): this {
    this.recorded += 1
    appendEvent(this.db, { ts: minutesAgo(ago), type, actor: 'policy', cardId: CARD, pr, head: pr === null ? null : HEAD, dedupeKey: `${type}:${CARD}:${this.recorded}`, payload, legacy: false })
    return this.reduced()
  }

  askTheOwner(): this {
    openOwnerWait(this.db, minutesAgo(0), 'policy', { need: 'decision', text: 'the owner is asked for a decision', command: cardDecisionCommand(CARD), card: CARD })
    return this.reduced()
  }

  queueLaunch(): this {
    queueTask(this.db, minutesAgo(30), { queue: 'launch', cardId: OVERLAPPING, generation: `admit-${OVERLAPPING}` })
    return this.reduced()
  }

  candidates(): number[] {
    return launchCandidates(LAUNCH_BUS.launches(this.db), () => true, () => NOW_MS, () => {}, [], () => LANES, FREE_MACHINE).map(candidate => candidate.cardId)
  }

  startIsHeld(): boolean {
    return startHold(LAUNCH_BUS.launches(this.db), OVERLAPPING, LANES, FREE_MACHINE, NOW_MS, []) !== null
  }

  releasedOverlaps(): number {
    return ownerWaitingOverlaps(LAUNCH_BUS.launches(this.db), NOW_MS, []).length
  }

  live(): boolean {
    return cardsBeatingLive(LAUNCH_BUS.launches(this.db), NOW_MS).has(CARD)
  }

  cardsReadFurther(): (number | undefined)[] {
    const launches = LAUNCH_BUS.launches(this.db)
    const read: (number | undefined)[] = []
    cardsBeatingLive({ ...launches, events: (query) => {
      read.push(query.card)
      return launches.events(query)
    } }, NOW_MS)
    return read
  }

  private reduced(): this {
    reduce(this.db, 'pending', projectionsOnTheFake())
    return this
  }
}

function withOpenPr(): Bench {
  return new Bench().admit(CARD).record(CARD_STARTED, { session: 'launch-1' }, 40).openPr().admit(OVERLAPPING)
}

describe('a card whose session has ended is not live', () => {
  it('an overlapping card starts on the tick the review ends and the owner is asked', () => {
    const bench = withOpenPr().beat({ session: 'review-1', step: 'review', task: REVIEW_TASK }).askTheOwner()
    expect(bench.candidates()).toEqual([])
    expect(bench.releasedOverlaps()).toBe(0)

    bench.record(TASK_COMPLETED, { task_key: REVIEW_TASK, queue: 'review', lease_gen: 1 })

    expect(bench.candidates()).toEqual([OVERLAPPING])
    expect(bench.releasedOverlaps()).toBe(1)
  })

  it('a queued launch of an overlapping card is held until the review ends', () => {
    const bench = withOpenPr().queueLaunch().beat({ session: 'review-1', step: 'review', task: REVIEW_TASK }).askTheOwner()
    expect(bench.startIsHeld()).toBe(true)

    expect(bench.record(TASK_COMPLETED, { task_key: REVIEW_TASK, queue: 'review', lease_gen: 1 }).startIsHeld()).toBe(false)
  })

  it('an answer round whose last heartbeat has step session and no task key ends with its task', () => {
    const bench = withOpenPr()
      .beat({ session: 'answer-1', step: 'answer', task: ANSWER_TASK, ago: 25 })
      .beat({ session: 'answer-1' })
      .askTheOwner()
    expect(bench.candidates()).toEqual([])

    bench.record(TASK_COMPLETED, { task_key: ANSWER_TASK, queue: 'answer', lease_gen: 1 })

    expect(bench.candidates()).toEqual([OVERLAPPING])
  })

  it('a session silent for 19 minutes with no recorded end holds and one silent for 21 minutes does not', () => {
    const silentFor = (ago: number): Bench => withOpenPr().beat({ session: 'review-1', step: 'review', task: REVIEW_TASK, ago }).askTheOwner()

    expect(silentFor(19).candidates()).toEqual([])
    expect(silentFor(21).candidates()).toEqual([OVERLAPPING])
  })

  it('a card whose review ended while its answer round runs still holds', () => {
    const bench = withOpenPr()
      .beat({ session: 'answer-1', step: 'answer', task: ANSWER_TASK, ago: 2 })
      .beat({ session: 'review-1', step: 'review', task: REVIEW_TASK })
      .record(TASK_COMPLETED, { task_key: REVIEW_TASK, queue: 'review', lease_gen: 1 })
      .askTheOwner()

    expect(bench.candidates()).toEqual([])
  })

  it('a card whose launch session ended and was continued is not launched a second time', () => {
    const bench = new Bench().admit(CARD)
    expect(bench.candidates()).toEqual([CARD])

    bench.record(CARD_STARTED, { session: 'launch-1', worktree: '/trees/3157' }, 10)
      .beat({ session: 'launch-1' })
      .record(CARD_SESSION_ENDED, { session: 'launch-1' })
      .record(CARD_CONTINUED, { session: 'launch-2', from: 'launch-1', worktree: '/trees/3157' })
      .admit(OVERLAPPING)

    expect(bench.live()).toBe(false)
    expect(bench.candidates()).toEqual([])
  })
})

describe('the recorded end of a session', () => {
  const reviewing = (): Bench => new Bench().admit(CARD).beat({ session: 'review-1', step: 'review', task: REVIEW_TASK })
  const launched = (): Bench => new Bench().admit(CARD).record(CARD_STARTED, { session: 'launch-1' }, 10).beat({ session: 'launch-1' })

  it.each([
    [TASK_COMPLETED, false],
    [TASK_FAILED, false],
    [TASK_EXPIRED, false],
    [TASK_RELEASED, true],
    [TASK_SUPERSEDED, true],
  ])('after %s of its task the card is live: %s', (type, live) => {
    expect(reviewing().record(type, { task_key: REVIEW_TASK }).live()).toBe(live)
  })

  it('the end of another task ends neither a session with a task nor one without', () => {
    expect(reviewing().record(TASK_COMPLETED, { task_key: ANSWER_TASK }).live()).toBe(true)
    expect(launched().record(TASK_COMPLETED, { task_key: ANSWER_TASK }).live()).toBe(true)
    expect(launched().record(TASK_COMPLETED, {}).live()).toBe(true)
  })

  it('card.stopped ends the session of the last start or continuation before it', () => {
    expect(launched().record(CARD_STOPPED, { reason: 'fault' }).live()).toBe(false)
    expect(launched().record(CARD_CONTINUED, { session: 'launch-2' }).beat({ session: 'launch-2' }).record(CARD_STOPPED, { reason: 'fault' }).record(CARD_SESSION_ENDED, { session: 'launch-1' }).live()).toBe(false)
  })

  it('card.stopped does not end a session that is not the last one started before it', () => {
    expect(reviewing().record(CARD_STARTED, { session: 'launch-1' }).record(CARD_STOPPED, { reason: 'fault' }).live()).toBe(true)
    expect(launched().record(CARD_CONTINUED, { session: 'launch-2' }).record(CARD_STOPPED, { reason: 'fault' }).live()).toBe(true)
    expect(launched().record(CARD_STOPPED, { reason: 'fault' }).record(CARD_CONTINUED, { session: 'launch-2' }).live()).toBe(false)
  })

  it('card.session.ended ends the session it names and no other', () => {
    expect(launched().record(CARD_SESSION_ENDED, { session: 'launch-1' }).live()).toBe(false)
    expect(launched().record(CARD_SESSION_ENDED, { session: 'launch-0' }).live()).toBe(true)
  })

  it('a heartbeat recorded after the end makes the session live, whatever the times say', () => {
    expect(launched().record(CARD_SESSION_ENDED, { session: 'launch-1' }).beat({ session: 'launch-1', ago: 5 }).live()).toBe(true)
    expect(launched().record(CARD_SESSION_ENDED, { session: 'launch-1' }, 5).live()).toBe(false)
  })

  it('a session that took a second task is ended by the end of that task', () => {
    const resumed = (): Bench => reviewing().record(TASK_COMPLETED, { task_key: REVIEW_TASK }).beat({ session: 'review-1', step: 'answer', task: ANSWER_TASK })

    expect(resumed().live()).toBe(true)
    expect(resumed().record(TASK_COMPLETED, { task_key: ANSWER_TASK }).live()).toBe(false)
  })

  it('only a card whose last heartbeat is fresh is read further, by its own number', () => {
    expect(launched().cardsReadFurther()).toEqual([CARD])
    expect(new Bench().admit(CARD).beat({ session: 'launch-1', ago: 21 }).cardsReadFurther()).toEqual([])
  })
})
