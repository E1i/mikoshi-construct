import type { WindowWatchRepository } from '../core/repositories/window-watch-repository.js'
import type { SessionMeter } from './eddies-measure.js'
import type { BoardBeat, BusEvent, CardActivity, StuckPr, Wake, WatchDeps, WatchSignal } from './watch.js'
import type { SessionOwner } from './window-heartbeat.js'
import { mkdirSync, realpathSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { cardHoldOn, holdLayersOn } from '../core/card/card-hold.js'
import { BUS_PULSE, POLICY_DENIED, PR_OBSERVED, WINDOW_HEARTBEAT, WINDOW_REQUEST, WINDOW_WOKEN, WITNESS_RECORDED } from '../core/events/events.js'
import { defaultBusPath } from '../core/layout/bus-path.js'
import { defaultHandoffDir } from '../core/layout/handoff-dir.js'
import { machineDir, machineQuiet } from '../core/quality/machine-sessions.js'
import { windowPresenceAt } from '../core/repositories/window-presence-repository.js'
import { windowWatchRepositoryOf } from '../core/repositories/window-watch-repository.js'
import { sessionBeatsOfTheBus, WINDOW_SESSION_BUS, windowClientOfTheBus } from '../supervisor/composition.js'
import { noWindowRefusal } from './tab.js'
import { WatchCursorRefusal } from './watch-cursor-repository.js'
import { holdsReadBy } from './watch-holds.js'
import { ownerAnswersOfWaits } from './watch-owner-answer.js'
import { WatchRefusal } from './watch-refusal.js'
import { readWokenSignals, readWokenStalls, rememberSignals, rememberStalls } from './watch-store.js'
import { boardStaleOf, CLOSED_PR, DOWNS_READ_MS, downsOf, emitLine, IN_FLIGHT_CARDS, lastWorkerBeat, OPEN_PR, OWNER_ANSWER_TYPES, parseWatchArgs, RELEASE_LOOP_TYPES, runOnce, runTail, stalledOf, stuckOf, USAGE, wakeKey, WAKING_BUS_EVENTS, watchForever, WOKEN_SIGNALS, WOKEN_STALLS } from './watch.js'
import { windowBeat, windowOf } from './window-heartbeat.js'
import { startedByTheWindow, windowOpenPrs } from './window-prs.js'
import { requestActor } from './window-requests.js'

type OpenedBus = ReturnType<typeof WINDOW_SESSION_BUS.openBus>
type EventRow = ReturnType<typeof WINDOW_SESSION_BUS.events>[number]

const WRITTEN_BY_THE_WAIT: ReadonlySet<string> = new Set([WINDOW_HEARTBEAT, WINDOW_WOKEN])

const untimed = (row: EventRow): BusEvent => ({ id: row.id, type: row.type, cardId: row.card_id, pr: row.pr, head: row.head, payload: row.payload })
const eventOfRow = (row: EventRow): BusEvent => ({ ...untimed(row), ts: row.ts })

function readBus<T>(bus: string, read: (db: OpenedBus) => T): T {
  const db = WINDOW_SESSION_BUS.openBus(bus)
  try {
    return read(db)
  }
  finally {
    db.close()
  }
}

function readWatch<T>(bus: string, read: (watch: WindowWatchRepository, db: OpenedBus) => T): T {
  return readBus(bus, db => read(windowWatchRepositoryOf(db, WINDOW_SESSION_BUS), db))
}

function lastBusId(bus: string): number {
  return readBus(bus, WINDOW_SESSION_BUS.lastEventId)
}

function busEventsAfter(bus: string, id: number): BusEvent[] {
  return readBus(bus, (db) => {
    const ofTypes = (types: readonly string[], after: number): BusEvent[] => WINDOW_SESSION_BUS.events(db, { types, since: after, legacy: WINDOW_SESSION_BUS.EITHER_JOURNAL }).map(eventOfRow)
    return ownerAnswersOfWaits(ofTypes([...WAKING_BUS_EVENTS, ...RELEASE_LOOP_TYPES], id), ofTypes, OWNER_ANSWER_TYPES)
  })
}

function lastPerPrUpTo(bus: string, type: string, id: number): BusEvent[] {
  return readBus(bus, db => WINDOW_SESSION_BUS.lastPer(db, WINDOW_SESSION_BUS.BY_PR, { types: [type], before: id + 1, legacy: WINDOW_SESSION_BUS.EITHER_JOURNAL }).map(untimed))
}

function windowPrs(bus: string): ReadonlySet<number> {
  return readWatch(bus, watch => new Set(windowOpenPrs(watch).map(open => open.pr)))
}

function ownRequest(bus: string, actor: string, request: number): boolean {
  return readBus(bus, db => WINDOW_SESSION_BUS.events(db, { ids: [request], types: [WINDOW_REQUEST], legacy: WINDOW_SESSION_BUS.EITHER_JOURNAL }).some(row => row.actor === actor))
}

function ofTypesUpTo(bus: string, types: readonly string[], id: number): BusEvent[] {
  return readBus(bus, db => WINDOW_SESSION_BUS.events(db, { types, before: id + 1, legacy: WINDOW_SESSION_BUS.EITHER_JOURNAL }).map(eventOfRow))
}

function observedHeads(bus: string, pr: number, beforeId: number): string[] {
  const observed = readBus(bus, db => WINDOW_SESSION_BUS.events(db, { types: [PR_OBSERVED], pr, before: beforeId, legacy: WINDOW_SESSION_BUS.EITHER_JOURNAL }))
  const lastAt = new Map(observed.flatMap(row => row.head === null ? [] : [[row.head, row.id] as const]))
  return [...lastAt].sort((a, b) => a[1] - b[1]).map(([head]) => head)
}

function signalsReader(bus: string): (now: number) => WatchSignal[] {
  let read: { at: number, beat: string | undefined, board: BoardBeat | undefined } | undefined
  return (now) => {
    if (read === undefined || Math.abs(now - read.at) >= DOWNS_READ_MS)
      read = { at: now, ...readBus(bus, db => ({ beat: lastWorkerBeat(sessionBeatsOfTheBus(db).lastProcessBeats()), board: WINDOW_SESSION_BUS.lastBoardBeat(db) })) }
    return [...downsOf(read.beat, now), ...boardStaleOf(WINDOW_SESSION_BUS, read.board, read.at)]
  }
}

function heldWithItsPullRequestClosed(watch: WindowWatchRepository, cardId: number): boolean {
  if (cardHoldOn(holdsReadBy(watch), cardId) === null)
    return false
  const states = watch.pullRequestStatesOf(cardId)
  return states.includes(CLOSED_PR) && !states.includes(OPEN_PR)
}

function stalls(bus: string, now: number): CardActivity[] {
  return readWatch(bus, (watch, db) => {
    const pulse = WINDOW_SESSION_BUS.latest(db, { types: [BUS_PULSE], legacy: WINDOW_SESSION_BUS.EITHER_JOURNAL })
    const cards = watch.lastActivityOfCardsIn(IN_FLIGHT_CARDS).map(row => ({ cardId: row.card_id!, lastEventId: row.id, lastType: row.type, lastTs: row.ts }))
    return stalledOf(cards, pulse?.ts ?? undefined, now).filter(card => !heldWithItsPullRequestClosed(watch, card.cardId))
  })
}

function stuckPrs(bus: string): StuckPr[] {
  return readWatch(bus, watch => stuckOf(windowOpenPrs(watch)))
}

function windowHolds(bus: string, card: number): boolean {
  return readWatch(bus, watch => startedByTheWindow(watch.startOf(card)) || holdLayersOn(holdsReadBy(watch), card).takeover !== null)
}

function recordWake(bus: string, actor: string, wake: Wake, ts: string): void {
  readBus(bus, db => WINDOW_SESSION_BUS.appendEvent(db, { ts, type: WINDOW_WOKEN, actor, cardId: wake.card ?? null, pr: null, head: null, dedupeKey: wakeKey(actor, wake, ts), payload: { through: wake.through, lines: wake.lines, quiet: wake.quiet }, legacy: false }))
}

export function windowActedSince(bus: string, actors: ReadonlySet<string>, mark: number): boolean {
  return readBus(bus, db => WINDOW_SESSION_BUS.events(db, { since: mark, legacy: WINDOW_SESSION_BUS.EITHER_JOURNAL }).some(row => row.actor !== null && actors.has(row.actor) && !WRITTEN_BY_THE_WAIT.has(row.type)))
}

export function productionDeps(handoff: string, bus: string, client: SessionOwner & SessionMeter, env: NodeJS.ProcessEnv = process.env): WatchDeps {
  const woken = path.join(handoff, WOKEN_STALLS)
  const actor = requestActor(WINDOW_SESSION_BUS, client, env)
  return {
    bus,
    heldQueues: WINDOW_SESSION_BUS.HEARTBEAT_QUEUES,
    openStore: WINDOW_SESSION_BUS.openStore,
    lastBusId: () => lastBusId(bus),
    busEventsAfter: id => busEventsAfter(bus, id),
    observedUpTo: id => lastPerPrUpTo(bus, PR_OBSERVED, id),
    witnessedUpTo: id => lastPerPrUpTo(bus, WITNESS_RECORDED, id),
    deniedUpTo: id => ofTypesUpTo(bus, [POLICY_DENIED], id),
    releasedUpTo: id => ofTypesUpTo(bus, RELEASE_LOOP_TYPES, id),
    windowPrs: () => windowPrs(bus),
    ownRequest: request => ownRequest(bus, actor, request),
    observedHeads: (pr, beforeId) => observedHeads(bus, pr, beforeId),
    stalls: () => stalls(bus, Date.now()),
    stuck: () => stuckPrs(bus),
    wokenStalls: () => readWokenStalls(woken),
    rememberStalls: stalls => rememberStalls(woken, stalls),
    signals: signalsReader(bus),
    wokenSignals: () => readWokenSignals(path.join(handoff, WOKEN_SIGNALS)),
    rememberSignals: signals => rememberSignals(path.join(handoff, WOKEN_SIGNALS), signals),
    quiet: () => machineQuiet(machineDir(process.env)),
    windowHolds: card => windowHolds(bus, card),
    woken: wake => recordWake(bus, actor, wake, new Date().toISOString()),
    emit: emitLine,
    beforeCommit: async () => {},
    beat: windowBeat(client, windowPresenceAt(WINDOW_SESSION_BUS), bus, windowOf(client, env), env, Date.now),
  }
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseWatchArgs(process.argv.slice(2))
  if (args === undefined) {
    console.error(USAGE)
    process.exit(2)
  }
  const client = windowClientOfTheBus()
  if ('kind' in client) {
    console.error(`miko:watch: ${client.reason}`)
    process.exit(1)
  }
  const refusal = noWindowRefusal(client, process.env)
  if (refusal !== null) {
    console.error(`miko:watch: ${refusal}`)
    process.exit(1)
  }
  const handoff = defaultHandoffDir()
  mkdirSync(handoff, { recursive: true })
  const deps = productionDeps(handoff, defaultBusPath(), client)
  try {
    if (args.tail)
      console.log(runTail(handoff, deps, Date.now))
    else
      await (args.once ? runOnce(handoff, deps, Date.now, args.card) : watchForever(deps, Date.now))
  }
  catch (error) {
    if (!(error instanceof WatchRefusal || error instanceof WatchCursorRefusal))
      throw error
    console.error(error.message)
    process.exitCode = 1
  }
}
