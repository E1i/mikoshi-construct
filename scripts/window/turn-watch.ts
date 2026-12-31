import type { OpenWindowTurn, WindowTurn } from '../core/repositories/window-watch-repository.js'
import type { Programs } from '../ports/child-process.js'
import type { WindowMode } from '../ports/session.js'
import type { Status } from './loop.js'
import type { SessionOwner } from './window-heartbeat.js'
import { existsSync, realpathSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { MIKO_WATCH_COMMAND } from '../core/command-registry/owner-commands.js'
import { builtEntry } from '../core/layout/built-entry.js'
import { defaultBusPath } from '../core/layout/bus-path.js'
import { processPrograms } from '../ports/child-process.js'
import { windowTreeHomes } from './exit.js'
import { sessionHandoffOf } from './handoff-write.js'
import { HANDOFF_VARIABLE, PREFIX } from './loop.js'
import { handoffStatusOf, tabWindowIn } from './tab.js'
import { ONCE_STORE, watchHeld } from './watch-cursor-repository.js'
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

export const TURN_WATCH_ROOT = builtEntry(new URL('./turn-watch-root.ts', import.meta.url), import.meta.url).file

export interface TurnWatchBus {
  turnAt: OpenWindowTurn
  busWorktreeHome: (busPath: string) => string
}

export function watchIsLive(lastBeat: string | null, now: number): boolean {
  if (lastBeat === null)
    return false
  const at = Date.parse(lastBeat)
  return Number.isFinite(at) && now - at <= WINDOW_BEAT_MS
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

export type MoveAfterTurn = { kind: 'next-turn', card: number } | { kind: 'wait' }

export function moveAfterTurn(ownCard: () => number | null): MoveAfterTurn {
  const card = ownCard()
  return card === null ? { kind: 'wait' } : { kind: 'next-turn', card }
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
  const move = moveAfterTurn(deps.ownCard)
  if (move.kind === 'next-turn') {
    deps.err(ownCardHasNoPr(move.card))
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

function readTurn<T>(turnAt: OpenWindowTurn, bus: string, read: (turn: WindowTurn) => T | null): T | null {
  if (!existsSync(bus))
    return null
  const turn = turnAt(bus)
  try {
    return read(turn)
  }
  finally {
    turn.close()
  }
}

export function ownCardOn(turnAt: OpenWindowTurn, bus: string): number | null {
  return readTurn(turnAt, bus, turn => turn.ownCardWithoutPr())
}

function onceStoreOf(env: NodeJS.ProcessEnv, dir: string): string | null {
  const handoff = sessionHandoffOf({ ...env, [HANDOFF_VARIABLE]: '' }, os.homedir(), dir)
  return handoff === null ? null : path.join(path.dirname(handoff), ONCE_STORE)
}

export function realTurnWatchDeps(busPort: TurnWatchBus, client: SessionOwner, env: NodeJS.ProcessEnv, now: () => number, dir: string = process.cwd()): TurnWatchDeps {
  const tab = tabWindowIn(client, env, dir, windowTreeHomes(env, defaultBusPath(), busPort.busWorktreeHome))
  const handoff = sessionHandoffOf(env, os.homedir())
  const bus = defaultBusPath()
  const onceStore = onceStoreOf(env, dir)
  return {
    session: tab?.session ?? windowSessionOf(client, env),
    mode: tab === null ? 'loop' : 'tab',
    status: () => handoffStatusOf(handoff),
    lastBeat: session => readTurn(busPort.turnAt, bus, turn => turn.lastBeat(session)),
    watchRunning: () => onceStore !== null && watchHeld(onceStore),
    ownCard: () => ownCardOn(busPort.turnAt, bus),
    now,
    err: line => console.error(`${PREFIX}${line}`),
  }
}

export function runTurnWatchRoot(args: readonly string[], programs: Programs = processPrograms): number {
  return programs.runInTerminal(process.execPath, [...process.execArgv, TURN_WATCH_ROOT, ...args]).exitCode ?? 1
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = runTurnWatchRoot(process.argv.slice(2))
