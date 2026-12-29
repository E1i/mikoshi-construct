import type { Reading } from '../core/session/eddies.js'
import type { ClientAdapter, TokenCounters as Counters, Measured, MeasuredSubagent, SessionMeasures } from '../ports/client/contract.js'
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { repositoryRoot } from '../core/layout/built-entry.js'
import { contextLimitsOf, positive, stopReasonOf, UNKNOWN, WINDOW_CONTEXT_LINE } from '../core/session/eddies.js'
import { GAUGE_UNREAD, isUnmeasured, measuredOr, NO_TRANSCRIPT } from '../ports/client/contract.js'
import { cardLineOfConfig, EDDIES_CONFIG_FILE, eddiesConfigIn } from '../ports/eddies-config.js'
import { CARD_SIZE_VARIABLE, CARD_VARIABLE } from '../ports/session.js'

export type { Reading } from '../core/session/eddies.js'
export { NO_TRANSCRIPT, stopReasonOf, UNKNOWN, WINDOW_CONTEXT_LINE }

export const THRESHOLDS = ['context', 'spend'] as const
export type StopReason = typeof THRESHOLDS[number] | 'done' | 'core'

export const SESSION_EXIT_EVENT = 'session-exit'
export const PROJECT_VARIABLE = 'CLAUDE_PROJECT_DIR'
export const LOADED_CORE_VARIABLE = 'MIKO_LOADED_CORE'
export const LOADED_ROLE_VARIABLE = 'MIKO_LOADED_ROLE'
const CORE_FILE = path.join('architecture', 'window-core.md')
const CORE_VERSION_LINE = /^window-core v(\d+)$/m
export const EDDIES_JOURNAL_FILE = path.join('.construct', 'eddies.jsonl')
const BUDGET_WARN_EVENT = 'budget-warn'
const SESSION_CONTEXT_LEVEL = 'session-context'
const JOURNAL_VERSION = 1
const PLAIN_ID = /^[\w-]{1,128}$/
const REPO_ROOT = repositoryRoot(import.meta.dirname, '..', '..')

export const GAUGES_UNREAD = GAUGE_UNREAD

export interface SessionGauges {
  context?: number
  spent?: number
  model?: string
  subagents?: MeasuredSubagent[]
  reason?: typeof GAUGES_UNREAD | typeof NO_TRANSCRIPT
  error?: string
}

export interface ExitReadings {
  sessionId: Reading<string>
  start: Reading<Counters>
  end: Reading<Counters>
  context: Reading<number>
  contextSource: Reading<string>
  contextWarn: Reading<number>
  contextWarnSource: Reading<string>
  budgetWarned: Reading<boolean>
  spent: Reading<number>
  spendWarn: Reading<number>
  cards: Reading<number>
  busEvents: Reading<number>
  coreLoaded: Reading<number>
  coreOnMain: Reading<number>
}

export interface ExitLine {
  v: number
  event: typeof SESSION_EXIT_EVENT
  session_id: Reading<string>
  start: Reading<Counters>
  end: Reading<Counters>
  spent: Reading<number>
  measurement_basis: Reading<string>
  reason: StopReason
  cards: Reading<number>
  bus_events: Reading<number>
  at: string
}

export const UNREAD: ExitReadings = { sessionId: UNKNOWN, start: UNKNOWN, end: UNKNOWN, context: UNKNOWN, contextSource: UNKNOWN, contextWarn: UNKNOWN, contextWarnSource: UNKNOWN, budgetWarned: UNKNOWN, spent: UNKNOWN, spendWarn: UNKNOWN, cards: UNKNOWN, busEvents: UNKNOWN, coreLoaded: UNKNOWN, coreOnMain: UNKNOWN }

export function exitLineOf(readings: ExitReadings, reason: StopReason, at: string, measurementBasis: Reading<string> = UNKNOWN): ExitLine {
  return {
    v: JOURNAL_VERSION,
    event: SESSION_EXIT_EVENT,
    session_id: readings.sessionId,
    start: readings.start,
    end: readings.end,
    spent: readings.spent,
    measurement_basis: measurementBasis,
    reason,
    cards: readings.cards,
    bus_events: readings.busEvents,
    at,
  }
}

function attempt<T>(read: () => T | null | undefined): Reading<T> {
  try {
    return read() ?? UNKNOWN
  }
  catch {
    return UNKNOWN
  }
}

interface JournalLine {
  event?: unknown
  level?: unknown
  session_id?: unknown
}

function journalLinesOf(text: string): JournalLine[] {
  return text.split('\n').flatMap((line) => {
    try {
      const entry = JSON.parse(line) as unknown
      return entry !== null && typeof entry === 'object' ? [entry as JournalLine] : []
    }
    catch {
      return []
    }
  })
}

export type SessionMeter = Pick<ClientAdapter, 'measure'>

export function envAt(home: string, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return { ...env, HOME: home }
}

function unreadBecause(why: string): Pick<SessionGauges, 'reason' | 'error'> {
  return why === NO_TRANSCRIPT ? { reason: NO_TRANSCRIPT } : { reason: GAUGES_UNREAD, error: why }
}

export function gaugesOf({ context, spend, model, subagents }: Pick<SessionMeasures, 'context' | 'spend' | 'model' | 'subagents'>): SessionGauges {
  const unread = [context, spend, subagents].find(isUnmeasured)
  return {
    ...(isUnmeasured(context) ? {} : { context }),
    ...(isUnmeasured(spend) ? {} : { spent: spend }),
    ...(isUnmeasured(model) ? {} : { model }),
    ...(isUnmeasured(subagents) || subagents.length === 0 ? {} : { subagents }),
    ...(unread === undefined ? {} : unreadBecause(unread.unmeasured)),
  }
}

export function sessionGauges(home: string, root: string, session: string, client: SessionMeter): SessionGauges {
  return gaugesOf(client.measure({ session, cwd: root, env: envAt(home, {}) }))
}

export function contextOfCounters(counters: Counters | null): number | null {
  return counters === null ? null : counters.input + counters.cache_write + counters.cache_read
}

function cardLineOf(config: Record<string, unknown>, env: NodeJS.ProcessEnv) {
  return env[CARD_VARIABLE] ? cardLineOfConfig(config, env[CARD_SIZE_VARIABLE]) : null
}

function limitsOf(root: string, env: NodeJS.ProcessEnv, windowStart: number | null = null): { contextWarn: Reading<number>, contextWarnSource: Reading<string>, spendWarn: Reading<number> } {
  const config = eddiesConfigIn(root)
  if (config === null)
    return { contextWarn: UNKNOWN, contextWarnSource: UNKNOWN, spendWarn: UNKNOWN }
  const { contextWarn, contextWarnKey, spendWarn } = contextLimitsOf(config, cardLineOf(config, env), env, windowStart)
  return { contextWarn, contextWarnSource: contextWarnKey === UNKNOWN ? UNKNOWN : `${EDDIES_CONFIG_FILE} ${contextWarnKey}`, spendWarn }
}

export function coreVersionIn(root: string): Reading<number> {
  return attempt(() => positive(Number(CORE_VERSION_LINE.exec(readFileSync(path.join(root, CORE_FILE), 'utf8'))?.[1])))
}

function coreReadings(env: NodeJS.ProcessEnv, root: string): { coreLoaded: Reading<number>, coreOnMain: Reading<number> } {
  return { coreLoaded: attempt(() => positive(Number(env[LOADED_CORE_VARIABLE]))), coreOnMain: coreVersionIn(root) }
}

export interface BusActivity {
  cards: number
  busEvents: number
}

export type BusActivityReader = (busPath: string, startedAt: string) => BusActivity | null

export interface NoOwnSession {
  ownSession: () => null
}

function readingOf<T>(value: Measured<T>): Reading<T> {
  return measuredOr(value, UNKNOWN)
}

function budgetWarnedOf(root: string, session: string): Reading<boolean> {
  const journal = path.join(root, EDDIES_JOURNAL_FILE)
  return attempt(() => existsSync(journal) && journalLinesOf(readFileSync(journal, 'utf8')).some(line => line.event === BUDGET_WARN_EVENT && line.level === SESSION_CONTEXT_LEVEL && line.session_id === session))
}

export function realExitReadings(client: NoOwnSession, env: NodeJS.ProcessEnv, home: string, root: string, busPath: string): ExitReadings
export function realExitReadings(client: Pick<ClientAdapter, 'ownSession' | 'measure'>, env: NodeJS.ProcessEnv, home: string, root: string, busPath: string, busActivitySince: BusActivityReader): ExitReadings
export function realExitReadings(client: NoOwnSession | Pick<ClientAdapter, 'ownSession' | 'measure'>, env: NodeJS.ProcessEnv, home: string, root: string, busPath: string, busActivitySince: BusActivityReader = () => null): ExitReadings {
  const limits = { ...limitsOf(root, env), ...coreReadings(env, root) }
  const session = client.ownSession(env)
  if (session === null || !PLAIN_ID.test(session) || !('measure' in client))
    return { ...UNREAD, ...limits }
  const { startedAt, firstReply, lastReply, context, contextSource, spend } = client.measure({ session, cwd: root, env: envAt(home, env) })
  const bus = isUnmeasured(startedAt) ? UNKNOWN : attempt(() => busActivitySince(busPath, startedAt))
  return {
    sessionId: session,
    start: readingOf(firstReply),
    end: readingOf(lastReply),
    context: readingOf(context),
    contextSource: readingOf(contextSource),
    budgetWarned: budgetWarnedOf(root, session),
    spent: readingOf(spend),
    ...limits,
    ...limitsOf(root, env, contextOfCounters(measuredOr(firstReply, null))),
    cards: bus === UNKNOWN ? UNKNOWN : bus.cards,
    busEvents: bus === UNKNOWN ? UNKNOWN : bus.busEvents,
  }
}

export function projectRoot(env: NodeJS.ProcessEnv): string {
  const root = env[PROJECT_VARIABLE]
  return root !== undefined && root !== '' ? root : REPO_ROOT
}

export function appendExitLine(root: string, line: ExitLine): void {
  mkdirSync(path.join(root, '.construct'), { recursive: true })
  appendFileSync(path.join(root, EDDIES_JOURNAL_FILE), `${JSON.stringify(line)}\n`)
}
