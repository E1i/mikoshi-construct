import type { DatabaseSync } from 'node:sqlite'
import type { BusEventDraft } from '../core/bus-contract.js'
import type { WindowSignQuery, WindowSigns } from '../core/window-live.js'
import type { ClientAdapter, Role, RoleStamp } from '../ports/client/contract.js'
import type { WindowMode } from '../ports/session.js'
import type { SessionMeasure } from '../supervisor/heartbeat.js'
import type { BoardReads, BoardSliceRow } from './board.js'
import type { BusActivity, SessionGauges } from './eddies-measure.js'
import type { WindowCrawler } from './window-agents.js'
import os from 'node:os'
import process from 'node:process'
import { beatsLive } from '../core/cadence.js'
import { SESSION_HEARTBEAT, WINDOW_HEARTBEAT } from '../core/events.js'
import { jsonText, lastLoopBeats, newestFirst } from '../core/window-live.js'
import { isUnread } from '../ports/client/contract.js'
import { windowModeOf } from '../ports/session.js'
import { measureSession } from '../supervisor/heartbeat.js'
import { agentsMarkOf } from './agents-journal.js'
import { scheduledBeat } from './beat-schedule.js'
import { LOADED_CORE_VARIABLE, LOADED_ROLE_VARIABLE } from './eddies-measure.js'
import { windowPresenceOf } from './window-agents.js'

export { LOOP_PROCESS } from '../core/window-live.js'
export { WINDOW_BEAT_MS } from './beat-schedule.js'

const PROJECT_VARIABLE = 'CLAUDE_PROJECT_DIR'
const SESSION_ID = /^[^:\s]+$/
const SQLITE_BUSY = 5
const PRIMARY_RESULT_CODE = 0xFF

export interface LiveWindowReads {
  events: (db: DatabaseSync, query: Omit<WindowSignQuery, 'from'>) => ReturnType<WindowSigns['events']>
}

export interface WindowBeatWrites {
  appendEvent: (db: DatabaseSync, event: BusEventDraft) => boolean
  windowActor: string
}

export interface WindowBeatBus extends LiveWindowReads, WindowBeatWrites {
  openBus: (busPath: string) => DatabaseSync
}

export interface BusActivityReads {
  portAt: (busPath: string) => <T>(absent: T, read: (db: DatabaseSync) => T) => T
  eventsSince: (db: DatabaseSync, ts: string) => { events: number, cards: number }
}

function liveWindowBeats(bus: LiveWindowReads, db: DatabaseSync, root: string, ownSession: string): { session: string, ts: string }[] {
  const latest = new Map<string, string>()
  for (const beat of bus.events(db, { types: [WINDOW_HEARTBEAT], valid: true, mentions: jsonText(root) })) {
    const session = beat.data?.session
    if (beat.data?.root !== root || session === undefined || session === null || session === ownSession)
      continue
    const held = latest.get(String(session))
    if (held === undefined || beat.ts > held)
      latest.set(String(session), beat.ts)
  }
  return [...latest].map(([session, ts]) => ({ session, ts })).sort(newestFirst)
}

export function loopBeatsOn(signs: WindowSigns, db: DatabaseSync): { name: string, ts: string }[] {
  return lastLoopBeats(db, signs)
}

export function busActivitySince(bus: BusActivityReads, busPath: string, startedAt: string): BusActivity | null {
  return bus.portAt(busPath)<BusActivity | null>(null, (db) => {
    const since = bus.eventsSince(db, startedAt)
    return { cards: since.cards, busEvents: since.events }
  })
}

export interface WindowSession {
  session: string
  mode: WindowMode
  root?: string
}

export type SessionOwner = Pick<ClientAdapter, 'ownSession'>

export function windowOf(client: SessionOwner, env: NodeJS.ProcessEnv): WindowSession | null {
  const session = client.ownSession(env)?.trim()
  const mode = windowModeOf(env)
  const root = env[PROJECT_VARIABLE]?.trim()
  if (mode === null || session === undefined || !SESSION_ID.test(session))
    return null
  return root === undefined || root === '' ? { session, mode } : { session, mode, root }
}

export function otherLiveWindows(bus: LiveWindowReads, db: DatabaseSync, window: WindowSession, nowMs: number): { session: string, ts: string }[] {
  if (window.root === undefined)
    return []
  return liveWindowBeats(bus, db, window.root, window.session).filter(beat => beatsLive(beat.ts, nowMs))
}

export function anotherWindowLine(root: string, others: { session: string, ts: string }[]): string {
  return `another window lives in ${root}: ${others.map(other => `session ${other.session} beat at ${other.ts}`).join(', ')}; name it to the owner before writing here`
}

export function windowSessionOf(client: SessionOwner, env: NodeJS.ProcessEnv): string | null {
  const window = windowOf(client, env)
  return window?.mode === 'loop' ? window.session : null
}

export interface WindowLook {
  core?: number
  role?: Role
  role_version?: number
  instruction_sha?: string
  instruction_unread?: string
  crawlers: WindowCrawler[]
  skills: string[]
}

export type WindowBeatFields = SessionGauges & Partial<WindowLook> & { mode?: WindowMode, root?: string }

export type WindowLooker = (window: WindowSession) => WindowLook

export function loadedCoreOf(env: NodeJS.ProcessEnv): number | null {
  const core = Number(env[LOADED_CORE_VARIABLE])
  return Number.isSafeInteger(core) && core > 0 ? core : null
}

function parsedObject(text: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(text)
    return typeof parsed === 'object' && parsed !== null ? parsed as Record<string, unknown> : null
  }
  catch {
    return null
  }
}

export function loadedRoleOf(env: NodeJS.ProcessEnv): RoleStamp | null {
  const { role, role_version, instruction_sha, instruction_unread } = parsedObject(env[LOADED_ROLE_VARIABLE] ?? '') ?? {}
  if (role !== 'window' || typeof role_version !== 'number')
    return null
  if (typeof instruction_sha === 'string')
    return { role, role_version, instruction_sha }
  return typeof instruction_unread === 'string' ? { role, role_version, instruction_unread } : null
}

export function lookAtWindow(window: WindowSession, env: NodeJS.ProcessEnv, home: string = os.homedir()): WindowLook {
  const core = loadedCoreOf(env)
  return { ...(core === null ? {} : { core }), ...loadedRoleOf(env), ...windowPresenceOf(home, window.root ?? process.cwd(), window.session) }
}

export function recordWindowHeartbeat(bus: WindowBeatWrites, db: DatabaseSync, ts: string, session: string, fields: WindowBeatFields = {}): boolean {
  return bus.appendEvent(db, { ts, type: WINDOW_HEARTBEAT, actor: `${bus.windowActor}${session}`, cardId: null, pr: null, head: null, dedupeKey: `${WINDOW_HEARTBEAT}:${session}:${ts}`, payload: { session, ...fields }, legacy: false })
}

export type UnreadGauge = 'model' | 'spent'

export interface CardGauges {
  card: number
  ts: string
  context: number | null
  spent: number | null
  model: string | null
  unread: UnreadGauge[]
}

export interface WindowGauges {
  session: string | null
  ts: string
  context: number | null
  spent: number | null
  model: string | null
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function positiveOrNull(value: unknown): number | null {
  const number = numberOrNull(value)
  return number !== null && number > 0 ? number : null
}

function textOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function unreadOf(gauges: Pick<CardGauges, 'spent' | 'model'>): UnreadGauge[] {
  return [...(gauges.model === null ? ['model' as const] : []), ...(gauges.spent === null ? ['spent' as const] : [])]
}

export function cardGauges(bus: Pick<BoardReads, 'slices'>): CardGauges[] {
  const beats = bus.slices.where({ card: 'any' }).slice(SESSION_HEARTBEAT, ['context', 'spent', 'model'], 'last-per-card')
  return beats.map((row) => {
    const gauges = { card: row.card!, ts: row.ts!, context: numberOrNull(row.fields.context), spent: positiveOrNull(row.fields.spent), model: isUnread(row.fields.model) ? null : textOrNull(row.fields.model) }
    return { ...gauges, unread: unreadOf(gauges) }
  })
}

export const WINDOW_GAUGE_FIELDS = ['session', 'context', 'spent', 'model'] as const

export function windowGauges(row: Omit<BoardSliceRow<typeof WINDOW_GAUGE_FIELDS[number]>, 'card'> | undefined): WindowGauges | null {
  if (row === undefined)
    return null
  const gauges = { session: textOrNull(row.fields.session), ts: row.ts!, context: numberOrNull(row.fields.context), spent: numberOrNull(row.fields.spent), model: textOrNull(row.fields.model) }
  return gauges.context === null && gauges.spent === null ? null : gauges
}

export type AgentsMarker = (window: WindowSession) => string | null

function markWindowAgents(window: WindowSession): string | null {
  return agentsMarkOf(window.root ?? process.cwd())
}

export function windowBeat(bus: WindowBeatBus, busPath: string, window: WindowSession | null, env: NodeJS.ProcessEnv, now: () => number, measure: SessionMeasure = measureSession, say: (line: string) => void = line => console.error(line), look: WindowLooker = seen => lookAtWindow(seen, env), marker: AgentsMarker = markWindowAgents): () => void {
  if (window === null)
    return () => {}
  const named = new Set<string>()
  const tick = scheduledBeat(now, () => marker(window), (at) => {
    const db = bus.openBus(busPath)
    try {
      const others = otherLiveWindows(bus, db, window, at).filter(other => !named.has(other.session))
      if (window.root !== undefined && others.length > 0) {
        say(anotherWindowLine(window.root, others))
        others.forEach(other => named.add(other.session))
      }
      recordWindowHeartbeat(bus, db, new Date(at).toISOString(), window.session, { mode: window.mode, ...(window.root === undefined ? {} : { root: window.root }), ...measure(window.session), ...look(window) })
    }
    finally {
      db.close()
    }
  })
  return () => {
    try {
      tick()
    }
    catch (error) {
      if (!busLocked(error))
        throw error
    }
  }
}

function busLocked(error: unknown): boolean {
  const code = (error as { errcode?: unknown } | null)?.errcode
  return typeof code === 'number' && (code & PRIMARY_RESULT_CODE) === SQLITE_BUSY
}
