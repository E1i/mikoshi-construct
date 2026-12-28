import type { LaunchRepository } from '../../../core/repositories/launch-repository.js'
import type { LatestSessionStart } from '../../../nodes/launch/launch-candidates.js'
import type { StartedCard } from '../../../nodes/launch/launch-executor.js'
import type { SessionContinuer } from '../../../nodes/launch/launch-starter.js'
import type { SessionContinuationParts } from '../../../nodes/launch/session-continuation.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { DROPPED_CARD, RUNNING_CARD } from '../../../core/card/card-automaton.js'
import { BOARD_ALARM, CARD_CONTINUED, CARD_SESSION_ENDED, CARD_STOPPED, CARD_WAITING, SESSION_STALLED, TASK_SUPERSEDED } from '../../../core/events/events.js'
import { MAX_RESTARTS } from '../../../nodes/launch/continuation.js'
import { OWNER_STOP_CAUSE, SessionContinuation } from '../../../nodes/launch/session-continuation.js'
import { LAUNCH_LIMIT_MINUTES, LAUNCH_START_MINUTES, LAUNCH_UNSTARTED, NO_HEARTBEAT_CAUSE, SessionStops, TIME_LIMIT_CAUSE } from '../../../nodes/launch/session-stops.js'
import { launchesInMemory } from './launches-in-memory.js'

const NODE_DIR = path.resolve(import.meta.dirname, '../../../nodes/launch')
const PARTS = ['session-stops.ts', 'session-continuation.ts']
const LINE_LIMIT = 700
const MINUTE = 60_000
const STARTED_AT = Date.parse('2026-12-25T10:00:00.000Z')
const CARD = 7
const ACTOR = 'worker:launch:w1'
const COMPLETED = 'completed'
const SESSION: StartedCard = { session: 's-7', worktree: '/trees/mc-7', branch: 'feat/seven', base: 'f'.repeat(40), pid: 4242, pgid: 4242, contour: 'cheap' }
const NEXT = { ...SESSION, session: 's-8', pid: 4343, pgid: 4343 }
const START: LatestSessionStart = { id: 3, ts: new Date(STARTED_AT).toISOString(), dedupe_key: 'card.started:7', payload: JSON.stringify(SESSION), card_id: CARD, state: RUNNING_CARD }
const TASK = { task_key: 'launch:7', state: COMPLETED, event_id: 2 } as unknown as NonNullable<ReturnType<LaunchRepository['taskOfCard']>>
const RESET = new Date(STARTED_AT + 60 * MINUTE).toISOString()

const sourceOf = (part: string): string => readFileSync(path.join(NODE_DIR, part), 'utf8')

function stopsOver(over: Partial<LaunchRepository> = {}, diesOnStop = true) {
  const room = { now: STARTED_AT, live: true }
  const { launches, appended } = launchesInMemory([], { taskOfCard: () => TASK, ...over })
  const stop = vi.fn(() => {
    room.live = !diesOnStop
  })
  const collected = vi.fn()
  const stops = new SessionStops({
    launches,
    completed: COMPLETED,
    actor: ACTOR,
    clock: () => new Date(room.now),
    silentMs: MINUTE,
    cards: () => ({ appendedOnCard: () => false }),
    starters: { cheap: { stop } },
    processes: { commandLine: () => room.live ? `sh -c card-session ${SESSION.session}` : null, signalGroup: () => {} },
    pidAlive: () => true,
    collected,
  })
  return { stops, room, appended, stop, collected, types: () => appended.map(event => event.type) }
}

function continuationOver(over: Partial<SessionContinuationParts> = {}, repository: Partial<LaunchRepository> = {}) {
  const room = { now: STARTED_AT }
  const { launches, appended } = launchesInMemory([], repository)
  const continueFrom = vi.fn<SessionContinuer['continueFrom']>(() => ({ kind: 'started', card: NEXT }))
  const machine = { claim: vi.fn<SessionContinuationParts['machine']['claim']>(() => ({ kind: 'claimed' }) as ReturnType<SessionContinuationParts['machine']['claim']>), release: vi.fn(), started: vi.fn() }
  const stopFor = vi.fn<SessionContinuationParts['stopFor']>(() => true)
  const buildHandoff = vi.fn()
  const continuer: SessionContinuer = { continueFrom }
  const continuation = new SessionContinuation({ launches, actor: ACTOR, clock: () => new Date(room.now), env: {}, continuer, starters: {}, machine, host: { waitForASlot: () => false }, buildHandoff, ownerStopped: () => false, stopFor, ...over })
  return { continuation, continuer, room, appended, continueFrom, machine, stopFor, buildHandoff }
}

describe('the launch worker is split by duty', () => {
  it('the launch worker and the parts split from it have at most 700 lines each', () => {
    for (const part of ['launch-worker.ts', ...PARTS])
      expect(sourceOf(part).trimEnd().split('\n').length, part).toBeLessThanOrEqual(LINE_LIMIT)
  })

  it('no part loads the worker, the other part or a connection to the bus', () => {
    for (const part of PARTS)
      expect(sourceOf(part), part).not.toMatch(/launch-worker\.js|session-stops\.js|session-continuation\.js|sqlite/)
  })
})

describe('the part that stops sessions stands alone', () => {
  it('a session past its time is ended without the worker of the launch', () => {
    const { stops, room, appended, stop, collected, types } = stopsOver()
    room.now += LAUNCH_LIMIT_MINUTES * MINUTE - 1
    stops.alarmStalls(START, { ...SESSION, step: 'launch' })
    expect(types()).toEqual([])

    room.now += 1
    stops.alarmStalls(START, { ...SESSION, step: 'launch' })
    expect(types()).toEqual([SESSION_STALLED, BOARD_ALARM])
    expect(appended[1]).toMatchObject({ dedupeKey: `${BOARD_ALARM}:${TIME_LIMIT_CAUSE}:${START.dedupe_key}:${START.ts}`, payload: { task_key: TASK.task_key, reason: TIME_LIMIT_CAUSE } })
    expect(stop).not.toHaveBeenCalled()

    appended.length = 0
    expect(stops.stopLive(START, SESSION, OWNER_STOP_CAUSE, 'the owner stopped it')).toBe(true)
    expect(stop).toHaveBeenCalledExactlyOnceWith(SESSION)
    expect(collected).toHaveBeenCalledExactlyOnceWith(SESSION, { cardId: CARD, ts: START.ts })
    expect(types()).toEqual([CARD_STOPPED, TASK_SUPERSEDED, BOARD_ALARM])
    expect(appended[0]).toMatchObject({ actor: ACTOR, cardId: CARD, dedupeKey: `${CARD_STOPPED}:${OWNER_STOP_CAUSE}:${START.dedupe_key}`, payload: { reason: 'fault', detail: `${OWNER_STOP_CAUSE}: the owner stopped it` } })
  })

  it('a session that outlives its stop records no end', () => {
    const { stops, collected, types } = stopsOver({}, false)
    expect(stops.stopLive(START, SESSION, OWNER_STOP_CAUSE, 'why')).toBe(false)
    expect(stops.endOutOfRunning(START, SESSION)).toBe(false)
    expect(collected).not.toHaveBeenCalled()
    expect(types()).toEqual([])
  })

  it('a silent session is alarmed once its pull request is missing, never when it has one', () => {
    const silent = stopsOver()
    silent.room.now += 20 * MINUTE
    silent.stops.alarmStalls(START, SESSION)
    expect(silent.appended[1]).toMatchObject({ type: BOARD_ALARM, payload: { reason: NO_HEARTBEAT_CAUSE } })

    const published = stopsOver({ pullRequestSince: () => true })
    published.room.now += 20 * MINUTE
    published.stops.alarmStalls(START, SESSION)
    expect(published.types()).toEqual([])
  })

  it('a session out of its running card ends with the reason of its card', () => {
    const live = stopsOver()
    expect(live.stops.endOutOfRunning({ ...START, state: DROPPED_CARD }, SESSION)).toBe(true)
    expect(live.appended).toMatchObject([{ type: CARD_SESSION_ENDED, payload: { stopped: true, detail: expect.stringContaining('was stopped at the drop') } }])

    const gone = stopsOver()
    gone.room.live = false
    expect(gone.stops.endOutOfRunning({ ...START, state: 'stopped' }, SESSION)).toBe(true)
    expect(gone.stop).not.toHaveBeenCalled()
    expect(gone.appended).toMatchObject([{ payload: { stopped: false, detail: expect.stringContaining('had no process left') } }])
  })

  it('a start that never began gives its lease back at the line and not before', () => {
    const failTask = vi.fn<LaunchRepository['failTask']>(() => 'queued')
    const lease = { task_key: TASK.task_key, card_id: CARD, lease_gen: 2, leased_at: START.ts }
    const { stops, room } = stopsOver({ failTask, unstartedLeases: () => [lease] })
    room.now += LAUNCH_START_MINUTES * MINUTE - 1
    expect(stops.expireUnstartedLeases()).toEqual([])
    room.now += 1
    expect(stops.expireUnstartedLeases()).toEqual([TASK.task_key])
    expect(failTask).toHaveBeenCalledExactlyOnceWith(expect.anything(), new Date(room.now).toISOString(), expect.objectContaining({ taskKey: TASK.task_key, leaseGen: 2, actor: ACTOR }), { reason: LAUNCH_UNSTARTED, withdraw: false }, MINUTE)
  })

  it('a silent fault raises no alarm, and only a completed launch is superseded', () => {
    const quiet = stopsOver()
    expect(quiet.stops.faultStop(START.ts, START, { dedupeKey: 'k', detail: 'd', code: 'c', silent: true })).toBe(true)
    expect(quiet.types()).toEqual([CARD_STOPPED, TASK_SUPERSEDED])
    expect(quiet.appended[0]).toMatchObject({ payload: { code: 'c' } })

    const queued = stopsOver({ taskOfCard: () => ({ ...TASK, state: 'queued' }) })
    queued.stops.faultStop(START.ts, START, { dedupeKey: 'k', detail: 'd' })
    expect(queued.types()).toEqual([CARD_STOPPED, BOARD_ALARM])
  })
})

describe('the part that goes on with a card stands alone', () => {
  it('the wait for the usage limit is recorded, and the card goes on only after the reset', () => {
    const { continuation, room, appended, continueFrom, buildHandoff } = continuationOver()
    expect(continuation.waitForTheReset(START, SESSION, RESET)).toBe(false)
    expect(appended).toMatchObject([{ type: CARD_WAITING, cardId: CARD }])

    room.now = Date.parse(RESET) - 1
    expect(continuation.relaunchAfterTheReset(START, SESSION, RESET)).toBe(false)
    expect(continueFrom).not.toHaveBeenCalled()

    room.now = Date.parse(RESET)
    continuation.relaunchAfterTheReset(START, SESSION, RESET)
    expect(buildHandoff).toHaveBeenCalledOnce()
    expect(continueFrom).toHaveBeenCalledOnce()
    expect(appended.at(-1)).toMatchObject({ type: CARD_CONTINUED, dedupeKey: `${CARD_CONTINUED}:${START.dedupe_key}`, payload: { session: NEXT.session, from: SESSION.session, continuation: 1, contour: 'cheap' } })
  })

  it('the owner stop and the last restart stop the card before a slot is claimed', () => {
    const owner = continuationOver({ ownerStopped: () => true })
    expect(owner.continuation.continueSession(START, SESSION, owner.continuer, 'ended')).toBe(true)
    expect(owner.stopFor).toHaveBeenCalledExactlyOnceWith(START, OWNER_STOP_CAUSE, expect.stringContaining('ended; the owner stopped the card'))
    expect(owner.machine.claim).not.toHaveBeenCalled()

    const spent = continuationOver({}, { continuationsOf: () => MAX_RESTARTS })
    expect(spent.continuation.mayContinueAgain(START)).toBe(false)
    expect(spent.continuation.continueAfterOverspend(START, SESSION)).toBe(true)
    expect(spent.buildHandoff).not.toHaveBeenCalled()
    expect(spent.stopFor).toHaveBeenCalledExactlyOnceWith(START, 'continuation-limit', expect.any(String))
    expect(spent.machine.claim).not.toHaveBeenCalled()
  })

  it('a refused continuation gives its slot back and stops the card', () => {
    const refusing: SessionContinuer = { continueFrom: () => ({ kind: 'refused', denial: { reason: 'start_failed', detail: 'no tree' } }) as ReturnType<SessionContinuer['continueFrom']> }
    const { continuation, machine, stopFor, appended } = continuationOver({ continuer: refusing })
    expect(continuation.continueAtContextLine(START, SESSION, true)).toBe(true)
    expect(machine.release).toHaveBeenCalledOnce()
    expect(machine.started).not.toHaveBeenCalled()
    expect(stopFor).toHaveBeenCalledExactlyOnceWith(START, 'continuation-refused', expect.stringContaining('no tree'))
    expect(appended).toEqual([])
  })

  it('with no continuer the card stops under the cause of its end', () => {
    const { continuation, stopFor } = continuationOver({ continuer: undefined })
    continuation.continueAfterOverspend(START, SESSION)
    continuation.continueAtContextLine(START, SESSION, false)
    continuation.relaunchAfterTheReset(START, SESSION, START.ts)
    expect(stopFor.mock.calls.map(([, cause]) => cause)).toEqual(['eddies-stop', 'continuation-refused', 'continuation-refused'])
  })
})
