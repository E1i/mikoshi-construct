import type { BusEvent, CardActivity, StuckPr, Wake, WatchDeps } from '../../window/watch.js'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as holds from '../../core/card/card-hold.js'
import { BOARD_ALARM, CARD_HELD, CARD_STARTED, CARD_STOPPED, EVENT_PAYLOADS, MERGE_DONE, OWNER_WAIT_OPENED, PR_CLOSED, REVIEW_RECORDED, SESSION_HEARTBEAT, SESSION_STALLED, TASK_COMPLETED, TASK_RELEASED, WINDOW_HEARTBEAT, WINDOW_WOKEN } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { MACHINE_DIR_VARIABLE, MACHINE_LIMIT_FILE, machineDir, machineQuiet } from '../../core/quality/machine-sessions.js'
import { windowWatchRepositoryOf } from '../../core/repositories/window-watch-repository.js'
import { RELEASES_IN_A_ROW } from '../../window/release-loop.js'
import { ONCE_STORE, OnceStore } from '../../window/watch-cursor-repository.js'
import { holdsReadBy } from '../../window/watch-holds.js'
import { ownerAnswersOfWaits } from '../../window/watch-owner-answer.js'
import * as watchStore from '../../window/watch-store.js'
import * as watch from '../../window/watch.js'
import { BOARD_STALE, CATCHUP_LAG, caughtUpLine, deliverOnce, FACTORY_DOWN, FACTORY_DOWN_MS, FACTORY_START, selectOnce, tick, watchState } from '../../window/watch.js'
import { LOOP_PROCESS } from '../../window/window-heartbeat.js'
import * as windowPrs from '../../window/window-prs.js'
import { STARTER_ACTOR } from '../../window/window-prs.js'
import { requestActor } from '../../window/window-requests.js'
import { lastProcessBeatsOn, recordProcessHeartbeatOn } from '../bus/bound-supervisor.js'
import * as windowHeartbeat from '../bus/bound-window.js'
import { busOnFakeStore, sessionBusOnFakeStore, watchBusOnFakeStore, watchDepsOnFakeStore } from '../bus/bus-fake.js'
import { claudeClient } from '../client/claude-client.js'

const SESSION_BUS = sessionBusOnFakeStore(DatabaseSync, Rejection, EVENT_PAYLOADS)
const WINDOW_SESSION_BUS = watchBusOnFakeStore(DatabaseSync, Rejection, existsSync)
const productionDeps = watchDepsOnFakeStore(WINDOW_SESSION_BUS, { watch, store: watchStore, holds, holdsReadBy, repositoryOf: windowWatchRepositoryOf, prs: windowPrs, heartbeat: windowHeartbeat, lastProcessBeatsOn, ownerAnswersOfWaits, requestActor, quiet: () => machineQuiet(machineDir(process.env)), env: process.env })
const { appendEvent, openBus, recordBoardBeat } = busOnFakeStore(DatabaseSync, Rejection)
const { BOARD_STALE_TICKS, BOARD_TIMER_PERIOD_MS, EITHER_JOURNAL, events } = WINDOW_SESSION_BUS

const OUTSIDE_TOUCHES = 'outside-touches'
const CARD = 1903
const QUEUE = 'launch'
const TASK = 'launch:1903'
const FIRST_TS = '2026-11-15T17:05:00.000Z'
const LOOP_WORDING = `released ${RELEASES_IN_A_ROW} times in a row with reason ${OUTSIDE_TOUCHES}, first at ${FIRST_TS}`
const FROM_START = { offset: 0, busId: 0 }

const dirs: string[] = []

beforeEach(() => {
  vi.stubEnv(MACHINE_DIR_VARIABLE, aDir())
})

afterEach(() => {
  vi.unstubAllEnvs()
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true })
})

interface Bus {
  dir: string
  file: string
  next: number
}

function aBus(): Bus {
  const dir = mkdtempSync(path.join(tmpdir(), 'watch-wakes-'))
  dirs.push(dir)
  return { dir, file: path.join(dir, 'bus.db'), next: 0 }
}

function write(bus: Bus, type: string, payload: Record<string, unknown>, ts = FIRST_TS): void {
  bus.next += 1
  const db = openBus(bus.file)
  try {
    appendEvent(db, { ts, type, actor: 'worker:test:s1', cardId: CARD, pr: null, head: null, dedupeKey: `${type}:${bus.next}`, payload: JSON.stringify(payload), legacy: false })
  }
  finally {
    db.close()
  }
}

function release(bus: Bus, reason = OUTSIDE_TOUCHES, task = TASK, ts = FIRST_TS): void {
  write(bus, TASK_RELEASED, { task_key: task, queue: QUEUE, lease_gen: bus.next + 1, reason }, ts)
}

function complete(bus: Bus, task = TASK): void {
  write(bus, TASK_COMPLETED, { task_key: task, queue: QUEUE, lease_gen: bus.next + 1 })
}

function depsOf(bus: Bus, emitted: string[] = []): WatchDeps {
  return { ...productionDeps(bus.dir, bus.file, claudeClient), beat: () => {}, emit: async (line) => {
    emitted.push(line)
  } }
}

function loopLines(lines: readonly string[]): string[] {
  return lines.filter(line => line.startsWith(`bus ${TASK_RELEASED}`))
}

const NOW = Date.parse('2026-11-19T08:50:00.000Z')
const MINUTE_MS = 60_000
const WORKER = 'worker:launch:4242'

function beat(bus: Bus, process: string, at: number): void {
  const db = openBus(bus.file)
  try {
    recordProcessHeartbeatOn(SESSION_BUS, db, new Date(at).toISOString(), process)
  }
  finally {
    db.close()
  }
}

async function onceLines(bus: Bus): Promise<string[]> {
  const emitted: string[] = []
  const store = OnceStore.open(WINDOW_SESSION_BUS.openStore, path.join(bus.dir, ONCE_STORE), { file: path.join(bus.dir, 'legacy.json'), text: undefined }, () => FROM_START, Date.now)
  try {
    await deliverOnce(store, depsOf(bus, emitted), () => NOW)
  }
  finally {
    store.close()
  }
  return emitted.flatMap(line => line.split('\n'))
}

function downLines(lines: readonly string[], kind: string): string[] {
  return lines.filter(line => line.startsWith(`${kind}:`))
}

describe('miko:watch wakes the window on a factory that stopped', () => {
  it('a bus with no pulse for N minutes wakes the window with factory down', async () => {
    const bus = aBus()
    beat(bus, WORKER, NOW - FACTORY_DOWN_MS - MINUTE_MS)
    const lines = downLines(await onceLines(bus), FACTORY_DOWN)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain(`the last at ${new Date(NOW - FACTORY_DOWN_MS - MINUTE_MS).toISOString()}`)
    const deps = depsOf(bus)
    expect(downLines(tick(watchState(deps), deps, NOW), FACTORY_DOWN)).toEqual([])
  })

  it('a bus whose workers wrote no heartbeat for 10 minutes wakes the window with factory down and names miko start', () => {
    expect(FACTORY_DOWN_MS).toBe(10 * MINUTE_MS)
    const alive = aBus()
    beat(alive, WORKER, NOW - FACTORY_DOWN_MS + MINUTE_MS)
    const aliveDeps = depsOf(alive)
    expect(downLines(tick(watchState(aliveDeps), aliveDeps, NOW), FACTORY_DOWN)).toEqual([])
    const down = aBus()
    beat(down, WORKER, NOW - FACTORY_DOWN_MS - MINUTE_MS)
    beat(down, `${LOOP_PROCESS}window-loop`, NOW)
    const deps = depsOf(down)
    const state = watchState(deps)
    const woken = downLines(tick(state, deps, NOW), FACTORY_DOWN)
    expect(woken).toHaveLength(1)
    expect(woken[0]).toContain(`no bus worker wrote a heartbeat for 11 minutes`)
    expect(woken[0]).toContain(FACTORY_START)
    expect(downLines(tick(state, deps, NOW), FACTORY_DOWN)).toEqual([])
    const never = aBus()
    const neverDeps = depsOf(never)
    expect(downLines(tick(watchState(neverDeps), neverDeps, NOW), FACTORY_DOWN)).toEqual([])
  })

  it('a factory that came back and stopped again wakes the window again', () => {
    const bus = aBus()
    beat(bus, WORKER, NOW - FACTORY_DOWN_MS - MINUTE_MS)
    const deps = depsOf(bus)
    const state = watchState(deps)
    expect(downLines(tick(state, deps, NOW), FACTORY_DOWN)).toHaveLength(1)
    const later = NOW + 30 * MINUTE_MS
    beat(bus, WORKER, later - FACTORY_DOWN_MS - MINUTE_MS)
    expect(downLines(tick(state, deps, later), FACTORY_DOWN)).toHaveLength(1)
  })

  it('a live window session heartbeat does not mask a factory whose workers stopped', () => {
    const bus = aBus()
    beat(bus, WORKER, NOW - FACTORY_DOWN_MS - MINUTE_MS)
    write(bus, WINDOW_HEARTBEAT, { session: 'w-1' }, new Date(NOW).toISOString())
    const deps = depsOf(bus)
    expect(downLines(tick(watchState(deps), deps, NOW), FACTORY_DOWN)).toHaveLength(1)
  })

  it('a card session heartbeat does not count as a bus worker heartbeat', () => {
    const bus = aBus()
    beat(bus, WORKER, NOW - FACTORY_DOWN_MS - MINUTE_MS)
    write(bus, SESSION_HEARTBEAT, { session: 's1' }, new Date(NOW).toISOString())
    const deps = depsOf(bus)
    expect(downLines(tick(watchState(deps), deps, NOW), FACTORY_DOWN)).toHaveLength(1)
  })

  it('one long-dead worker beside a live worker does not wake the window', () => {
    const bus = aBus()
    beat(bus, 'worker:review:4243', NOW - FACTORY_DOWN_MS - 30 * MINUTE_MS)
    beat(bus, WORKER, NOW - MINUTE_MS)
    const deps = depsOf(bus)
    expect(downLines(tick(watchState(deps), deps, NOW), FACTORY_DOWN)).toEqual([])
  })

  it('a worker beat exactly N minutes old is still alive, and one a millisecond older is down', () => {
    const edge = aBus()
    beat(edge, WORKER, NOW - FACTORY_DOWN_MS)
    const edgeDeps = depsOf(edge)
    expect(downLines(tick(watchState(edgeDeps), edgeDeps, NOW), FACTORY_DOWN)).toEqual([])
    const past = aBus()
    beat(past, WORKER, NOW - FACTORY_DOWN_MS - 1)
    const pastDeps = depsOf(past)
    expect(downLines(tick(watchState(pastDeps), pastDeps, NOW), FACTORY_DOWN)).toHaveLength(1)
  })
})

function boardBeat(bus: Bus, at: number, building = false): void {
  const db = openBus(bus.file)
  try {
    recordBoardBeat(db, new Date(at).toISOString(), building)
  }
  finally {
    db.close()
  }
}

describe('miko:watch wakes the window on a board timer that stopped beating', () => {
  it('a board page not rewritten for 3 board ticks wakes the window with board stale', async () => {
    expect(BOARD_STALE_TICKS).toBe(3)
    const fresh = aBus()
    boardBeat(fresh, NOW - BOARD_STALE_TICKS * BOARD_TIMER_PERIOD_MS)
    const freshDeps = depsOf(fresh)
    expect(downLines(tick(watchState(freshDeps), freshDeps, NOW), BOARD_STALE)).toEqual([])
    const stale = aBus()
    beat(stale, WORKER, NOW)
    boardBeat(stale, NOW - BOARD_STALE_TICKS * BOARD_TIMER_PERIOD_MS - 1)
    const deps = depsOf(stale)
    const state = watchState(deps)
    const woken = downLines(tick(state, deps, NOW), BOARD_STALE)
    expect(woken).toHaveLength(1)
    expect(woken[0]).toContain(`no beat for ${BOARD_STALE_TICKS} board ticks of 10 s, the last at ${new Date(NOW - BOARD_STALE_TICKS * BOARD_TIMER_PERIOD_MS - 1).toISOString()}`)
    expect(downLines(tick(state, deps, NOW), FACTORY_DOWN)).toEqual([])
    expect(downLines(tick(state, deps, NOW), BOARD_STALE)).toEqual([])
    expect(downLines(await onceLines(stale), BOARD_STALE)).toHaveLength(1)
  })

  it('a board timer that beat again and stopped again wakes the window again, and a bus with no board beat does not', () => {
    const bus = aBus()
    boardBeat(bus, NOW - MINUTE_MS)
    const deps = depsOf(bus)
    const state = watchState(deps)
    expect(downLines(tick(state, deps, NOW), BOARD_STALE)).toHaveLength(1)
    const later = NOW + 30 * MINUTE_MS
    boardBeat(bus, later - MINUTE_MS)
    expect(downLines(tick(state, deps, later), BOARD_STALE)).toHaveLength(1)
    const never = aBus()
    const neverDeps = depsOf(never)
    expect(downLines(tick(watchState(neverDeps), neverDeps, NOW), BOARD_STALE)).toEqual([])
  })

  function boardLinesAt(bus: Bus, now: number): string[] {
    const deps = depsOf(bus)
    return downLines(tick(watchState(deps), deps, now), BOARD_STALE)
  }

  it('a board build that has run for 2 minutes at most does not wake the window, and a longer one does', () => {
    const bus = aBus()
    boardBeat(bus, NOW, true)
    for (const runMs of [BOARD_STALE_TICKS * BOARD_TIMER_PERIOD_MS + 1, 2 * MINUTE_MS])
      expect(boardLinesAt(bus, NOW + runMs)).toEqual([])
    expect(boardLinesAt(bus, NOW + 2 * MINUTE_MS + 1)).toEqual([expect.stringContaining(`the board build which began at ${new Date(NOW).toISOString()} has not ended for 120 s`)])
  })

  it('a last beat that ended a projection more than 3 ticks ago wakes the window with the line of a silent timer', () => {
    const bus = aBus()
    const ended = NOW + MINUTE_MS
    const staleMs = BOARD_STALE_TICKS * BOARD_TIMER_PERIOD_MS
    boardBeat(bus, NOW, true)
    boardBeat(bus, ended)
    expect(boardLinesAt(bus, ended + staleMs)).toEqual([])
    expect(boardLinesAt(bus, ended + staleMs + 1)).toEqual([expect.stringContaining(`the board timer wrote no beat for 3 board ticks of 10 s, the last at ${new Date(ended).toISOString()}; the board page is not being rewritten, and what it shows is as old as that beat`)])
  })

  it('an end beat after a start beat clears the mark, so the next build is timed from its own start', () => {
    const bus = aBus()
    boardBeat(bus, NOW, true)
    boardBeat(bus, NOW + MINUTE_MS)
    boardBeat(bus, NOW + 2 * MINUTE_MS, true)
    expect(boardLinesAt(bus, NOW + 4 * MINUTE_MS)).toEqual([])
    expect(boardLinesAt(bus, NOW + 4 * MINUTE_MS + 1)).toHaveLength(1)
  })
})

function signalsOf(bus: Bus): (now: number) => readonly { kind: string }[] {
  const signals = productionDeps(bus.dir, bus.file, claudeClient).signals
  if (signals === undefined)
    throw new Error('productionDeps reads no signals')
  return signals
}

function boardStaleKinds(signals: readonly { kind: string }[]): string[] {
  return signals.map(signal => signal.kind).filter(kind => kind === BOARD_STALE)
}

const HEALTHY_BOARD_BEAT_AGE_MS = 14_500
const SECOND_MS = 1000

describe('miko:watch judges the board beat against the time it read it', () => {
  it('a beat fresh when read is not stale when the cached read is judged 29 s later', () => {
    const bus = aBus()
    boardBeat(bus, NOW - HEALTHY_BOARD_BEAT_AGE_MS)
    const signals = signalsOf(bus)
    expect(boardStaleKinds(signals(NOW))).toEqual([])
    expect(boardStaleKinds(signals(NOW + 29 * SECOND_MS))).toEqual([])
  })

  it('a board timer silent for more than three ticks still reads as stale', () => {
    const silent = aBus()
    boardBeat(silent, NOW - BOARD_STALE_TICKS * BOARD_TIMER_PERIOD_MS - 1)
    expect(boardStaleKinds(signalsOf(silent)(NOW))).toEqual([BOARD_STALE])
    const fell = aBus()
    boardBeat(fell, NOW - HEALTHY_BOARD_BEAT_AGE_MS)
    const signals = signalsOf(fell)
    expect(boardStaleKinds(signals(NOW))).toEqual([])
    expect(boardStaleKinds(signals(NOW + 30 * SECOND_MS))).toEqual([BOARD_STALE])
  })
})

describe('miko:watch wakes on a stalled session and on a release loop', () => {
  it('a session.stalled event wakes miko:watch --once', async () => {
    const bus = aBus()
    write(bus, SESSION_STALLED, { task_key: TASK, queue: QUEUE, lease_gen: 1, reason: 'silent', session: 's1', since: FIRST_TS, life: 'live' })
    const emitted: string[] = []
    const store = OnceStore.open(WINDOW_SESSION_BUS.openStore, path.join(bus.dir, ONCE_STORE), { file: path.join(bus.dir, 'legacy.json'), text: undefined }, () => ({ offset: 0, busId: 0 }), Date.now)
    try {
      await deliverOnce(store, depsOf(bus, emitted), Date.now)
    }
    finally {
      store.close()
    }
    expect(emitted).toHaveLength(1)
    expect(emitted[0]).toMatch(new RegExp(`^bus ${SESSION_STALLED.replace('.', '\\.')} card ${CARD} pr - `))
  })

  it('each --once wake of the window is written to the bus as window.woken, and that event wakes nothing', async () => {
    const bus = aBus()
    write(bus, SESSION_STALLED, { task_key: TASK, queue: QUEUE, lease_gen: 1, reason: 'silent', session: 's1', since: FIRST_TS, life: 'live' })
    const store = OnceStore.open(WINDOW_SESSION_BUS.openStore, path.join(bus.dir, ONCE_STORE), { file: path.join(bus.dir, 'legacy.json'), text: undefined }, () => FROM_START, Date.now)
    try {
      await deliverOnce(store, depsOf(bus), Date.now)
    }
    finally {
      store.close()
    }
    const db = openBus(bus.file)
    try {
      const woken = events(db, { types: [WINDOW_WOKEN], legacy: EITHER_JOURNAL })
      expect(woken).toHaveLength(1)
      expect(woken[0]?.data).toEqual({ through: 1, lines: 1, quiet: false })
      expect(woken[0]?.card_id).toBeNull()
    }
    finally {
      db.close()
    }
    expect(selectOnce({ offset: 0, busId: 1 }, depsOf(bus))?.line ?? null).toBeNull()
  })

  it('a --once --card wake is written to the bus as window.woken against that card', async () => {
    const card = aBus()
    vi.stubEnv(MACHINE_DIR_VARIABLE, card.dir)
    write(card, SESSION_STALLED, { task_key: TASK, queue: QUEUE, lease_gen: 1, reason: 'silent', session: 's1', since: FIRST_TS, life: 'live' })
    const store = OnceStore.open(WINDOW_SESSION_BUS.openStore, path.join(card.dir, ONCE_STORE), { file: path.join(card.dir, 'legacy.json'), text: undefined }, () => FROM_START, Date.now)
    try {
      await deliverOnce(store, depsOf(card), Date.now, CARD)
    }
    finally {
      store.close()
    }
    const db = openBus(card.file)
    try {
      const woken = events(db, { types: [WINDOW_WOKEN], legacy: EITHER_JOURNAL })
      expect(woken.map(row => [row.card_id, row.data])).toEqual([[CARD, { through: 1, lines: 1, quiet: false }]])
    }
    finally {
      db.close()
    }
  })

  it('three releases of one task with the same reason wake the watch once', () => {
    const bus = aBus()
    const deps = depsOf(bus)
    const state = watchState(deps)
    release(bus, OUTSIDE_TOUCHES, TASK, FIRST_TS)
    release(bus, OUTSIDE_TOUCHES, TASK, '2026-11-15T17:06:00.000Z')
    expect(loopLines(tick(state, deps, Date.now()))).toEqual([])
    release(bus, OUTSIDE_TOUCHES, TASK, '2026-11-15T17:07:00.000Z')
    const woken = loopLines(tick(state, deps, Date.now()))
    expect(woken).toHaveLength(1)
    expect(woken[0]).toContain(`card ${CARD} queue ${QUEUE} released ${RELEASES_IN_A_ROW} times in a row with reason ${OUTSIDE_TOUCHES}, first at ${FIRST_TS}`)
    expect(woken[0]).toMatch(new RegExp(`^bus ${TASK_RELEASED.replace('.', '\\.')} card ${CARD} pr - `))
    release(bus)
    expect(loopLines(tick(state, deps, Date.now()))).toEqual([])
  })

  it('a different reason between releases resets the count', () => {
    const bus = aBus()
    const deps = depsOf(bus)
    const state = watchState(deps)
    release(bus)
    release(bus)
    release(bus, 'busy')
    release(bus)
    expect(loopLines(tick(state, deps, Date.now()))).toEqual([])
    release(bus)
    expect(loopLines(tick(state, deps, Date.now()))).toEqual([])
    release(bus)
    expect(loopLines(tick(state, deps, Date.now()))).toHaveLength(1)
  })

  it('a completed lease between releases resets the count', () => {
    const bus = aBus()
    const deps = depsOf(bus)
    const state = watchState(deps)
    release(bus)
    release(bus)
    complete(bus)
    release(bus)
    release(bus)
    expect(loopLines(tick(state, deps, Date.now()))).toEqual([])
  })

  it('releases of another task do not count toward a task\'s run', () => {
    const bus = aBus()
    const deps = depsOf(bus)
    const state = watchState(deps)
    release(bus)
    release(bus, OUTSIDE_TOUCHES, 'launch:1958')
    release(bus)
    expect(loopLines(tick(state, deps, Date.now()))).toEqual([])
  })

  it('two releases before the watch started and a third after it wake the watch, and a completed lease before it starts clears them', () => {
    const bus = aBus()
    release(bus)
    release(bus)
    const deps = depsOf(bus)
    const state = watchState(deps)
    release(bus)
    expect(loopLines(tick(state, deps, Date.now()))).toHaveLength(1)
    const other = aBus()
    release(other)
    release(other)
    complete(other)
    const otherDeps = depsOf(other)
    const otherState = watchState(otherDeps)
    release(other)
    expect(loopLines(tick(otherState, otherDeps, Date.now()))).toEqual([])
  })

  it('a --once watch wakes on a release loop with the loop line', async () => {
    const bus = aBus()
    release(bus)
    release(bus)
    release(bus)
    const emitted: string[] = []
    const store = OnceStore.open(WINDOW_SESSION_BUS.openStore, path.join(bus.dir, ONCE_STORE), { file: path.join(bus.dir, 'legacy.json'), text: undefined }, () => FROM_START, Date.now)
    try {
      await deliverOnce(store, depsOf(bus, emitted), Date.now)
    }
    finally {
      store.close()
    }
    expect(emitted).toHaveLength(1)
    expect(emitted[0]).toContain(LOOP_WORDING)
  })

  it('selectOnce carries the loop line with and without a card filter, and a filter on another card leaves it out', () => {
    const bus = aBus()
    release(bus)
    release(bus)
    release(bus)
    const deps = depsOf(bus)
    expect(selectOnce(FROM_START, deps)?.line).toContain(LOOP_WORDING)
    expect(selectOnce(FROM_START, deps, CARD)?.line).toContain(LOOP_WORDING)
    expect(selectOnce(FROM_START, deps, CARD + 1)?.line ?? null).toBeNull()
  })

  it('a cursor more than the catch-up lag behind carries the loop line after the caught-up line', () => {
    const bus = aBus()
    for (let filler = 0; filler <= CATCHUP_LAG; filler++)
      write(bus, 'test.filler', {})
    release(bus)
    release(bus)
    release(bus)
    const deps = depsOf(bus)
    const end = deps.lastBusId()
    const lines = selectOnce(FROM_START, deps)?.line?.split('\n') ?? []
    expect(lines[0]).toBe(caughtUpLine(0, end))
    expect(lines.filter(line => line.includes(LOOP_WORDING))).toHaveLength(1)
    expect(selectOnce(FROM_START, deps, CARD)?.line).toContain(LOOP_WORDING)
    expect(selectOnce(FROM_START, deps, CARD + 1)?.line ?? null).toBeNull()
  })
})

const HELD = 2738
const FOREIGN = 2701
const QUIET_NOW = Date.parse('2026-12-07T03:00:00.000Z')
const LONG_AGO = '2026-12-07T01:00:00.000Z'

function aDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'watch-quiet-'))
  dirs.push(dir)
  return dir
}

function event(id: number, type: string, cardId: number | null, pr: number | null = null): BusEvent {
  return { id, type, cardId, pr, head: null, payload: '{}', ts: LONG_AGO }
}

interface Fake { deps: WatchDeps, wakes: Wake[], emitted: string[] }

function fakeDeps(bus: BusEvent[], quiet: boolean, extra: { stuck?: StuckPr[], stalls?: CardActivity[] } = {}): Fake {
  const wakes: Wake[] = []
  const emitted: string[] = []
  const deps: WatchDeps = {
    bus: 'fake',
    heldQueues: WINDOW_SESSION_BUS.HEARTBEAT_QUEUES,
    openStore: WINDOW_SESSION_BUS.openStore,
    lastBusId: () => Math.max(0, ...bus.map(each => each.id)),
    busEventsAfter: id => bus.filter(each => each.id > id),
    observedUpTo: () => [],
    witnessedUpTo: () => [],
    deniedUpTo: () => [],
    releasedUpTo: () => [],
    windowPrs: () => new Set(),
    ownRequest: () => false,
    observedHeads: () => [],
    stalls: () => extra.stalls ?? [],
    stuck: () => extra.stuck ?? [],
    wokenStalls: () => new Map(),
    rememberStalls: () => {},
    wokenSignals: () => new Map(),
    rememberSignals: () => {},
    quiet: () => quiet,
    windowHolds: card => card === HELD,
    woken: wake => wakes.push(wake),
    emit: async (line) => {
      emitted.push(line)
    },
    beforeCommit: async () => {},
    beat: () => {},
  }
  return { deps, wakes, emitted }
}

async function quietOnce(fake: Fake, card?: number): Promise<void> {
  const dir = aDir()
  const store = OnceStore.open(WINDOW_SESSION_BUS.openStore, path.join(dir, ONCE_STORE), { file: path.join(dir, 'legacy.json'), text: undefined }, () => FROM_START, Date.now)
  try {
    await deliverOnce(store, fake.deps, () => QUIET_NOW, card)
  }
  finally {
    store.close()
  }
}

const NOISE = [event(1, REVIEW_RECORDED, FOREIGN, 1901), event(2, PR_CLOSED, FOREIGN, 1901)]

describe('miko:watch --once with quiet on wakes the window only on what it has a move for', () => {
  it('with quiet on miko:watch --once stays asleep through a review.recorded and a pr.closed of a card the window does not hold and wakes on an owner wait opened after them', async () => {
    const fake = fakeDeps([...NOISE, event(3, OWNER_WAIT_OPENED, FOREIGN)], true)
    await quietOnce(fake)
    expect(fake.emitted).toHaveLength(1)
    expect(fake.emitted[0]).toMatch(new RegExp(`^bus ${OWNER_WAIT_OPENED.replaceAll('.', '\\.')} card ${FOREIGN} `))
    expect(fake.wakes).toEqual([{ through: 3, lines: 1, quiet: true }])
  })

  it('with quiet on the noise of a foreign card is skipped and moves the cursor past it, with nothing delivered', () => {
    const { deps } = fakeDeps(NOISE, true)
    expect(selectOnce(FROM_START, deps)).toEqual({ line: null, cursor: { offset: 0, busId: 2 } })
  })

  it('with quiet off the same review.recorded wakes the window as before', async () => {
    const fake = fakeDeps([...NOISE, event(3, OWNER_WAIT_OPENED, FOREIGN)], false)
    await quietOnce(fake)
    expect(fake.emitted[0]).toMatch(new RegExp(`^bus ${REVIEW_RECORDED.replaceAll('.', '\\.')} card ${FOREIGN} `))
    expect(fake.wakes).toEqual([{ through: 1, lines: 1, quiet: false }])
  })

  it('with quiet on a merge or a stop wakes the window only for the card it holds, and a board alarm wakes it for any', () => {
    const quietly = (bus: BusEvent[]): string | null | undefined => selectOnce(FROM_START, fakeDeps(bus, true).deps)?.line
    expect(quietly([event(1, MERGE_DONE, FOREIGN, 1901), event(2, CARD_STOPPED, FOREIGN)])).toBeNull()
    expect(quietly([event(1, MERGE_DONE, FOREIGN, 1901), event(2, MERGE_DONE, HELD, 1902)])).toMatch(new RegExp(`^bus ${MERGE_DONE.replaceAll('.', '\\.')} card ${HELD} `))
    expect(quietly([event(1, CARD_STOPPED, HELD)])).toMatch(new RegExp(`^bus ${CARD_STOPPED.replaceAll('.', '\\.')} card ${HELD} `))
    expect(quietly([event(1, BOARD_ALARM, null)])).toMatch(new RegExp(`^bus ${BOARD_ALARM.replaceAll('.', '\\.')} card - `))
  })

  it('with quiet on a stuck pull request and a stalled card do not wake the window, with quiet off they do', () => {
    const extra = { stuck: [{ pr: 1901, cardId: FOREIGN, head: null, reason: 'red CI', priority: null }], stalls: [{ cardId: FOREIGN, lastEventId: 1, lastType: REVIEW_RECORDED, lastTs: LONG_AGO }] }
    const quiet = fakeDeps([], true, extra).deps
    const loud = fakeDeps([], false, extra).deps
    const quietState = { ...watchState(quiet), stuck: new Set<string>(), stalls: new Set<string>() }
    const loudState = { ...watchState(loud), stuck: new Set<string>(), stalls: new Set<string>() }
    expect(tick(quietState, quiet, QUIET_NOW)).toEqual([])
    expect(tick(loudState, loud, QUIET_NOW)).toHaveLength(2)
  })

  it('with quiet on miko:watch --once delivers a signal without the stuck pull request and the stalled card beside it, and with quiet off records all three lines of the wake', async () => {
    const stuckPr: StuckPr = { pr: 1901, cardId: FOREIGN, head: null, reason: 'red CI', priority: null }
    const stall: CardActivity = { cardId: FOREIGN, lastEventId: 1, lastType: REVIEW_RECORDED, lastTs: LONG_AGO }
    const signal = { kind: BOARD_STALE, subject: 'board timer', facts: LONG_AGO, line: `${BOARD_STALE}: the board timer is silent` }
    const withSignal = (quiet: boolean): Fake => {
      const fake = fakeDeps([], quiet, { stalls: [stall] })
      let stuckReads = 0
      const stuckAfterTheStart = (): StuckPr[] => stuckReads++ === 0 ? [] : [stuckPr]
      return { ...fake, deps: { ...fake.deps, stuck: stuckAfterTheStart, signals: () => [signal] } }
    }
    const quiet = withSignal(true)
    await quietOnce(quiet)
    expect(quiet.emitted).toEqual([signal.line])
    expect(quiet.wakes).toEqual([{ through: 0, lines: 1, quiet: true }])
    const loud = withSignal(false)
    await quietOnce(loud)
    expect(loud.emitted).toHaveLength(1)
    expect(loud.emitted[0]?.split('\n')).toHaveLength(3)
    expect(loud.wakes).toEqual([{ through: 0, lines: 3, quiet: false }])
  })

  it('with quiet on a cursor more than the catch-up lag behind skips the noise of a foreign card and keeps the owner wait after it', () => {
    const end = CATCHUP_LAG + 10
    const bus = [...NOISE, event(end, OWNER_WAIT_OPENED, HELD)]
    const quiet = selectOnce(FROM_START, fakeDeps(bus, true).deps)?.line?.split('\n')
    expect(quiet).toEqual([caughtUpLine(0, end), expect.stringMatching(new RegExp(`^bus ${OWNER_WAIT_OPENED.replaceAll('.', '\\.')} card ${HELD} `))])
    const loud = selectOnce(FROM_START, fakeDeps(bus, false).deps)?.line?.split('\n') ?? []
    expect(loud.filter(line => line.startsWith(`bus ${PR_CLOSED} card ${FOREIGN} `))).toHaveLength(1)
  })

  it('the streaming tick drops a foreign review under quiet and keeps an owner wait', () => {
    const { deps } = fakeDeps([], true)
    const state = watchState(deps)
    const later = fakeDeps([...NOISE, event(3, OWNER_WAIT_OPENED, FOREIGN)], true).deps
    expect(tick(state, later, QUIET_NOW)).toEqual([expect.stringMatching(new RegExp(`^bus ${OWNER_WAIT_OPENED.replaceAll('.', '\\.')} `))])
  })
})

function quietMachine(): void {
  const machine = aDir()
  vi.stubEnv(MACHINE_DIR_VARIABLE, machine)
  writeFileSync(path.join(machine, MACHINE_LIMIT_FILE), JSON.stringify({ sessions: 3, quiet: true }))
}

function put(bus: Bus, type: string, actor: string, payload: Record<string, unknown>, pr: number | null = null): void {
  bus.next += 1
  const db = openBus(bus.file)
  try {
    appendEvent(db, { ts: LONG_AGO, type, actor, cardId: HELD, pr, head: null, dedupeKey: `${type}:${bus.next}`, payload: JSON.stringify(payload), legacy: false })
  }
  finally {
    db.close()
  }
}

function mergedUnderQuiet(started: Record<string, unknown>, held?: Record<string, unknown>): string | null | undefined {
  quietMachine()
  const bus = aBus()
  put(bus, CARD_STARTED, `${STARTER_ACTOR}4242`, started)
  if (held !== undefined)
    put(bus, CARD_HELD, 'owner', held)
  put(bus, MERGE_DONE, 'worker:merge:4243', { commit: 'c0ffee', rule: 'auto' }, 1902)
  return selectOnce(FROM_START, depsOf(bus))?.line
}

const MERGED_HELD = new RegExp(`^bus ${MERGE_DONE.replaceAll('.', '\\.')} card ${HELD} `)
const BY_A_SHIFT = { shift: 's1' }

describe('the production watch under quiet reads from the bus which cards the window holds', () => {
  it('a merge of a card a shift started stays asleep', () => {
    expect(mergedUnderQuiet(BY_A_SHIFT)).toBeNull()
  })

  it('a merge of a card the window started wakes the window', () => {
    expect(mergedUnderQuiet({})).toMatch(MERGED_HELD)
  })

  it('a merge of a card a shift started and the window took over wakes the window', () => {
    expect(mergedUnderQuiet(BY_A_SHIFT, { reason: 'no route', takeover: true })).toMatch(MERGED_HELD)
  })
})

describe('the quiet flag is read from the machine limit file', () => {
  it('quiet true in limit.json turns the production watch quiet, and its absence leaves it loud', () => {
    const machine = aDir()
    vi.stubEnv(MACHINE_DIR_VARIABLE, machine)
    const deps = productionDeps(aDir(), path.join(aDir(), 'bus.db'), claudeClient)
    expect(deps.quiet?.()).toBe(false)
    writeFileSync(path.join(machine, MACHINE_LIMIT_FILE), JSON.stringify({ sessions: 3, quiet: true }))
    expect(deps.quiet?.()).toBe(true)
    writeFileSync(path.join(machine, MACHINE_LIMIT_FILE), JSON.stringify({ sessions: 3, quiet: false }))
    expect(deps.quiet?.()).toBe(false)
  })
})
