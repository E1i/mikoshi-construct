import type { MachineLimitPort } from '../../../src/commands/limit.js'
import type { LimitKey, LimitValues } from '../../core/quality/machine-sessions.js'
import path from 'node:path'
import { MACHINE_LIMIT_FLAGS } from '../../../src/ui/limit-lore.js'
import { MACHINE_LIMIT_CHANGED } from '../../core/events/events.js'
import { holdsLimit, LIMIT_KEYS, MACHINE_LIMIT_FILE, machineLimits, writeMachineLimits } from '../../core/quality/machine-sessions.js'

export const LIMIT_REQUEST = 'limit'
export const LIMIT_WHO = ['owner', 'miko'] as const
export type LimitWho = typeof LIMIT_WHO[number]

export const LIMIT_USAGE = `${LIMIT_REQUEST} ${LIMIT_KEYS.map(key => `[--${MACHINE_LIMIT_FLAGS[key]} <${key === 'reviewModel' ? 'model' : 'n'}>]`).join(' ')}`

const DECIMAL = /^\d+(?:\.\d+)?$/

export type LimitGiven = Partial<Record<LimitKey, string>>

export type LimitValue = number | string

export interface LimitChange {
  key: LimitKey
  was: LimitValue | null
  became: LimitValue
}

export type LimitApplied
  = | { kind: 'written', file: string, changes: LimitChange[] }
    | { kind: 'invalid', key: LimitKey, given: string }
    | { kind: 'empty' }

export interface LimitEvent {
  type: typeof MACHINE_LIMIT_CHANGED
  ts: string
  payload: { who: LimitWho, key: LimitKey, was: LimitValue | null, became: LimitValue }
}

export interface LimitParts {
  dir: string
  who: LimitWho
  now: Date
  record: (event: LimitEvent) => void
}

function valueOf(key: LimitKey, given: string): LimitValue | null {
  if (key === 'reviewModel')
    return given
  return DECIMAL.test(given) ? Number(given) : null
}

export function limitGivenOf(argv: readonly string[]): LimitGiven {
  return Object.fromEntries(LIMIT_KEYS.flatMap((key) => {
    const at = argv.indexOf(`--${MACHINE_LIMIT_FLAGS[key]}`)
    return at === -1 ? [] : [[key, argv[at + 1] ?? '']]
  }))
}

export function parseLimit(given: LimitGiven): { kind: 'changes', changes: LimitValues } | Exclude<LimitApplied, { kind: 'written' }> {
  const changes: LimitValues = {}
  for (const key of LIMIT_KEYS) {
    const text = given[key]
    if (text === undefined)
      continue
    const value = valueOf(key, text)
    if (!holdsLimit(key, value))
      return { kind: 'invalid', key, given: text }
    changes[key] = value
  }
  return Object.keys(changes).length === 0 ? { kind: 'empty' } : { kind: 'changes', changes }
}

export function applyLimit(given: LimitGiven, parts: LimitParts): LimitApplied {
  const parsed = parseLimit(given)
  if (parsed.kind !== 'changes')
    return parsed
  const before = machineLimits(parts.dir).values
  writeMachineLimits(parts.dir, parsed.changes)
  const changes = LIMIT_KEYS.flatMap(key => parsed.changes[key] === undefined ? [] : [{ key, was: before[key] ?? null, became: parsed.changes[key] }])
  const ts = parts.now.toISOString()
  for (const change of changes.filter(change => change.was !== change.became))
    parts.record({ type: MACHINE_LIMIT_CHANGED, ts, payload: { who: parts.who, ...change } })
  return { kind: 'written', file: path.join(parts.dir, MACHINE_LIMIT_FILE), changes }
}

export function limitEventKey(event: LimitEvent): string {
  const { who, key, was, became } = event.payload
  return `${event.type}:${event.ts}:${who}:${key}:${String(was)}:${String(became)}`
}

export interface LimitPortParts extends Omit<LimitParts, 'now' | 'who'> {
  inSession: boolean
  now: () => Date
}

export function limitWhoOf(inSession: boolean): LimitWho {
  return inSession ? 'miko' : 'owner'
}

export function limitPortOf(parts: LimitPortParts): MachineLimitPort {
  return given => applyLimit(given, { dir: parts.dir, who: limitWhoOf(parts.inSession), now: parts.now(), record: parts.record })
}
