import type { OpenWindowPresence, ReadWindowPresence, WindowBeat, WindowPresenceRepository } from '../core/repositories/window-presence-repository.js'
import type { ClientAdapter, Measured, Role, RoleStamp, WindowCrawler } from '../ports/client/contract.js'
import type { WindowMode } from '../ports/session.js'
import type { SessionMeasure } from '../supervisor/heartbeat.js'
import type { BoardReads, BoardSliceRow } from './board.js'
import type { BusActivity, SessionGauges, SessionMeter } from './eddies-measure.js'
import os from 'node:os'
import process from 'node:process'
import { SESSION_HEARTBEAT, WINDOW_HEARTBEAT } from '../core/events/events.js'
import { beatsLive } from '../core/session/cadence.js'
import { isUnread } from '../ports/client/contract.js'
import { windowModeOf } from '../ports/session.js'
import { measureSession } from '../supervisor/heartbeat.js'
import { agentsFileText, agentsMarkOf, liveAgentStarts } from './agents-journal.js'
import { scheduledBeat } from './beat-schedule.js'
import { envAt, LOADED_CORE_VARIABLE, LOADED_ROLE_VARIABLE } from './eddies-measure.js'

export { LOOP_PROCESS } from '../core/session/window-live.js'
export { WINDOW_BEAT_MS } from './beat-schedule.js'

const PROJECT_VARIABLE = 'CLAUDE_PROJECT_DIR'
const SESSION_ID = /^[^:\s]+$/
const SQLITE_BUSY = 5
const PRIMARY_RESULT_CODE = 0xFF

export function busActivitySince(readAt: ReadWindowPresence, busPath: string, startedAt: string): BusActivity | null {
  return readAt(busPath)<BusActivity | null>(null, (presence) => {
    const since = presence.activitySince(startedAt)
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

export function otherLiveWindows(presence: Pick<WindowPresenceRepository, 'windowBeats'>, window: WindowSession, nowMs: number): WindowBeat[] {
  if (window.root === undefined)
    return []
  return presence.windowBeats(window.root).filter(beat => beat.session !== window.session && beatsLive(beat.ts, nowMs))
}

export function anotherWindowLine(root: string, others: WindowBeat[]): string {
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
  crawlers: Measured<WindowCrawler[]>
  skills: Measured<string[]>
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

export function lookAtWindow(client: SessionMeter, window: WindowSession, env: NodeJS.ProcessEnv, home: string = os.homedir()): WindowLook {
  const core = loadedCoreOf(env)
  const cwd = window.root ?? process.cwd()
  const { crawlers, skills } = client.measure({ session: window.session, cwd, env: envAt(home, env), agents: liveAgentStarts(agentsFileText(cwd), window.session) })
  return { ...(core === null ? {} : { core }), ...loadedRoleOf(env), crawlers, skills }
}

export function recordWindowHeartbeat(presence: Pick<WindowPresenceRepository, 'append' | 'windowActor'>, ts: string, session: string, fields: WindowBeatFields = {}): boolean {
  return presence.append({ ts, type: WINDOW_HEARTBEAT, actor: `${presence.windowActor}${session}`, cardId: null, pr: null, head: null, dedupeKey: `${WINDOW_HEARTBEAT}:${session}:${ts}`, payload: { session, ...fields }, legacy: false })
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

export function windowBeat(client: SessionMeter, open: OpenWindowPresence, busPath: string, window: WindowSession | null, env: NodeJS.ProcessEnv, now: () => number, measure: SessionMeasure = session => measureSession(client, session, env), say: (line: string) => void = line => console.error(line), look: WindowLooker = seen => lookAtWindow(client, seen, env), marker: AgentsMarker = markWindowAgents): () => void {
  if (window === null)
    return () => {}
  const named = new Set<string>()
  const tick = scheduledBeat(now, () => marker(window), (at) => {
    const presence = open(busPath)
    try {
      const others = otherLiveWindows(presence, window, at).filter(other => !named.has(other.session))
      if (window.root !== undefined && others.length > 0) {
        say(anotherWindowLine(window.root, others))
        others.forEach(other => named.add(other.session))
      }
      recordWindowHeartbeat(presence, new Date(at).toISOString(), window.session, { mode: window.mode, ...(window.root === undefined ? {} : { root: window.root }), ...measure(window.session), ...look(window) })
    }
    finally {
      presence.close()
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
