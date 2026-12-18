import type { DatabaseSync } from 'node:sqlite'
import type { CardOfWho, CardReads } from '../core/card-reads.js'
import type { WindowMode } from '../ports/session.js'
import type { Status } from './loop.js'
import type { SessionOwner } from './window-heartbeat.js'
import { existsSync, realpathSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { WINDOW_WHO } from '../../src/card/parking.js'
import { defaultBusPath } from '../core/bus-path.js'
import { RUNNING_CARD } from '../core/card-automaton.js'
import { cardReadsOf } from '../core/card-reads.js'
import { WINDOW_HEARTBEAT } from '../core/events.js'
import { MIKO_WATCH_COMMAND } from '../core/owner-commands.js'
import { claudeAdapterWith } from '../ports/client/claude/adapter.js'
import { settingsFlag, shiftSettings } from '../ports/shift-settings.js'
import { windowTreeHomes } from './exit.js'
import { sessionHandoffOf } from './handoff-write.js'
import { HANDOFF_VARIABLE, PREFIX } from './loop.js'
import { SESSION_BUS_PORT } from './session-bus-port.js'
import { handoffStatusOf, tabWindowIn } from './tab.js'
import { ONCE_STORE, watchHeld } from './watch-store.js'
import { WINDOW_BEAT_MS, windowSessionOf } from './window-heartbeat.js'

export const NOT_A_WINDOW = 'turn-watch: not a window session; no watch is required'
const RUNNING_WATCH = `no ${MIKO_WATCH_COMMAND} --once holds the cursor now with a window.heartbeat newer than ${WINDOW_BEAT_MS / 60_000} minutes`
export const NO_LIVE_WATCH = `turn-watch: this window session has ${RUNNING_WATCH}; run ${MIKO_WATCH_COMMAND} --once in the background before ending the turn`
export const LIVE_WATCH = `turn-watch: a live ${MIKO_WATCH_COMMAND} holds the cursor and beats for this window session`
export const TAB_CONTINUE = `turn-watch: the handoff of this tab window ends STATUS: CONTINUE; run ${MIKO_WATCH_COMMAND} --once and take the next move in this session`
export const TAB_STOPS = 'turn-watch: the handoff of this tab window ends neither STATUS: CONTINUE nor STATUS: OWNER; the turn ends'
export const OWNER_QUESTION_WAITS = `turn-watch: the handoff of this tab window ends STATUS: OWNER and ${RUNNING_WATCH}; the owner question is an owner wait on the board, not a turn end: run ${MIKO_WATCH_COMMAND} --once in the background and settle every other card while it waits`

export function ownCardHasNoPr(card: number): string {
  return `turn-watch: window card #${card} is running with no PR and no open owner wait; take its next step, no watch`
}

function ownCardsWithoutPr(reads: CardReads): CardOfWho[] {
  return reads.cardsOfWho(WINDOW_WHO).filter(card => card.state === RUNNING_CARD && card.pr === null)
}

export function ownCardWithoutPr(db: DatabaseSync): number | null {
  const bus = SESSION_BUS_PORT
  const reads = cardReadsOf(db, bus.busCardReads(db))
  const reading = bus.readCurrent(db, [bus.OWNER_WAITS, bus.CARDS], () => ({ waits: reads.openOwnerWaits(), cards: ownCardsWithoutPr(reads) }))
  if (reading.stale !== null)
    return null
  const waiting = new Set(reading.rows.waits.map(wait => wait.card))
  return reading.rows.cards.find(card => !waiting.has(card.id))?.id ?? null
}

export function watchIsLive(lastBeat: string | null, now: number): boolean {
  if (lastBeat === null)
    return false
  const at = Date.parse(lastBeat)
  return Number.isFinite(at) && now - at <= WINDOW_BEAT_MS
}

export function lastWindowBeat(db: DatabaseSync, session: string): string | null {
  const beats = SESSION_BUS_PORT.events(db, { types: [WINDOW_HEARTBEAT], mentions: session, valid: true, newestFirst: true })
  return beats.find(beat => beat.data?.session === session)?.ts ?? null
}

export interface TurnWatchDeps {
  session: string | null
  mode: WindowMode
  status: () => Status | null
  lastBeat: (session: string) => string | null
  watchRunning: () => boolean
  ownCard: () => number | null
  now: () => number
  err: (line: string) => void
}

function liveWatch(deps: TurnWatchDeps, session: string): boolean {
  return deps.watchRunning() && watchIsLive(deps.lastBeat(session), deps.now())
}

function tabTurn(deps: TurnWatchDeps, session: string): number {
  const status = deps.status()
  if (status === 'CONTINUE') {
    deps.err(TAB_CONTINUE)
    return 1
  }
  if (status !== 'OWNER') {
    deps.err(TAB_STOPS)
    return 0
  }
  if (!liveWatch(deps, session)) {
    deps.err(OWNER_QUESTION_WAITS)
    return 1
  }
  deps.err(LIVE_WATCH)
  return 0
}

export function runTurnWatch(deps: TurnWatchDeps): number {
  if (deps.session === null) {
    deps.err(NOT_A_WINDOW)
    return 0
  }
  const own = deps.ownCard()
  if (own !== null) {
    deps.err(ownCardHasNoPr(own))
    return 1
  }
  if (deps.mode === 'tab')
    return tabTurn(deps, deps.session)
  if (!liveWatch(deps, deps.session)) {
    deps.err(NO_LIVE_WATCH)
    return 1
  }
  deps.err(LIVE_WATCH)
  return 0
}

function readBus<T>(bus: string, read: (db: DatabaseSync) => T | null): T | null {
  if (!existsSync(bus))
    return null
  const db = SESSION_BUS_PORT.openBus(bus)
  try {
    return read(db)
  }
  finally {
    db.close()
  }
}

function onceStoreOf(env: NodeJS.ProcessEnv, dir: string): string | null {
  const handoff = sessionHandoffOf({ ...env, [HANDOFF_VARIABLE]: '' }, os.homedir(), dir)
  return handoff === null ? null : path.join(path.dirname(handoff), ONCE_STORE)
}

export function realTurnWatchDeps(client: SessionOwner, env: NodeJS.ProcessEnv, dir: string = process.cwd()): TurnWatchDeps {
  const tab = tabWindowIn(client, env, dir, windowTreeHomes(env, defaultBusPath(), SESSION_BUS_PORT.busWorktreeHome))
  const handoff = sessionHandoffOf(env, os.homedir())
  const bus = defaultBusPath()
  const onceStore = onceStoreOf(env, dir)
  return {
    session: tab?.session ?? windowSessionOf(client, env),
    mode: tab === null ? 'loop' : 'tab',
    status: () => handoffStatusOf(handoff),
    lastBeat: session => readBus(bus, db => lastWindowBeat(db, session)),
    watchRunning: () => onceStore !== null && watchHeld(onceStore),
    ownCard: () => readBus(bus, ownCardWithoutPr),
    now: () => Date.now(),
    err: line => console.error(`${PREFIX}${line}`),
  }
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = runTurnWatch(realTurnWatchDeps(claudeAdapterWith({ shiftSettings, settingsFlag }), process.env))
