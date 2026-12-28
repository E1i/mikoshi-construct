import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { windowModeOf } from '../layout/session-marks.js'

const EDDIES_JOURNAL = path.join('.construct', 'eddies.jsonl')
const BUDGET_EVENTS = ['budget-stop', 'budget-warn'] as const

export interface BudgetLine {
  event: typeof BUDGET_EVENTS[number]
  level: string
  spent: number
  limit: number
  tool: string | null
  at: string
  session: string
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '?'
}

function amount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : Number.NaN
}

function budgetOf(line: string): BudgetLine[] {
  try {
    const entry = JSON.parse(line) as Record<string, unknown> | null
    const event = BUDGET_EVENTS.find(name => name === entry?.event)
    if (entry == null || event === undefined)
      return []
    return [{ event, level: text(entry.level), spent: amount(entry.spent), limit: amount(entry.limit), tool: typeof entry.tool === 'string' ? entry.tool : null, at: text(entry.at), session: text(entry.session_id) }]
  }
  catch {
    return []
  }
}

const SPEND_LEVEL = 'session-spend'

export function spendStopOf(dir: string, session: string): BudgetLine | null {
  return readBudgetLines(dir).reverse().find(line => line.event === 'budget-stop' && line.level === SPEND_LEVEL && line.session === session) ?? null
}

export function readBudgetLines(dir: string | undefined): BudgetLine[] {
  if (dir === undefined)
    return []
  const file = path.join(dir, EDDIES_JOURNAL)
  try {
    return existsSync(file) ? readFileSync(file, 'utf8').split('\n').flatMap(budgetOf) : []
  }
  catch {
    return []
  }
}

export type WindowStop = 'context' | 'spend' | 'done' | 'core'

export const UNKNOWN = 'unknown'
export const WINDOW_CONTEXT_LINE = 'windowContextLine'
const LOOP_WINDOW = 'loop'

export type Reading<T> = T | typeof UNKNOWN

export interface ContextLine {
  line: number
  key: string
}

export interface StopReadings {
  context: Reading<number>
  contextWarn: Reading<number>
  budgetWarned: Reading<boolean>
  spent: Reading<number>
  spendWarn: Reading<number>
  coreLoaded: Reading<number>
  coreOnMain: Reading<number>
}

export function positive(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

export function windowStartKeyOf(start: number): string {
  return `start ${start} + ${WINDOW_CONTEXT_LINE}`
}

export function windowLineOf(config: Record<string, unknown>, inLoopWindow: boolean, start: number | null = null): ContextLine | null {
  const room = inLoopWindow ? positive(config[WINDOW_CONTEXT_LINE]) : null
  if (room === null)
    return null
  return start === null ? { line: room, key: WINDOW_CONTEXT_LINE } : { line: start + room, key: windowStartKeyOf(start) }
}

export interface ContextLimits {
  contextWarn: Reading<number>
  contextWarnKey: Reading<string>
  spendWarn: Reading<number>
}

export const CONTEXT_LIMIT_KEY = 'contextLimit × warnRatio'

function warnOf(limit: number | null, warnRatio: number | null): Reading<number> {
  return limit === null || warnRatio === null || warnRatio > 1 ? UNKNOWN : limit * warnRatio
}

export function contextLimitsOf(config: Record<string, unknown>, cardLine: ContextLine | null, env: NodeJS.ProcessEnv, windowStart: number | null = null): ContextLimits {
  const warnRatio = positive(config.warnRatio)
  const line = cardLine ?? windowLineOf(config, windowModeOf(env) === LOOP_WINDOW, windowStart)
  const contextWarn = line?.line ?? warnOf(positive(config.contextLimit), warnRatio)
  return {
    contextWarn,
    contextWarnKey: contextWarn === UNKNOWN ? UNKNOWN : line?.key ?? CONTEXT_LIMIT_KEY,
    spendWarn: warnOf(positive(config.sessionSpend), warnRatio),
  }
}

function atOrAbove(value: Reading<number>, limit: Reading<number>): boolean {
  return value !== UNKNOWN && limit !== UNKNOWN && value >= limit
}

function loadedCoreBelowMain(readings: StopReadings): boolean {
  return readings.coreLoaded !== UNKNOWN && readings.coreOnMain !== UNKNOWN && readings.coreLoaded < readings.coreOnMain
}

export function stopReasonOf(status: string | null, readings: StopReadings): WindowStop | null {
  if (status === 'DONE')
    return 'done'
  if (readings.context === UNKNOWN || atOrAbove(readings.context, readings.contextWarn) || readings.budgetWarned === true)
    return 'context'
  if (atOrAbove(readings.spent, readings.spendWarn))
    return 'spend'
  if (loadedCoreBelowMain(readings))
    return 'core'
  return null
}
