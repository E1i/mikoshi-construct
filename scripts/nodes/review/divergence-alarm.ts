import type { ReviewReadings } from '../../core/repositories/review-repository.js'
import { createHash } from 'node:crypto'
import { BOARD_ALARM, BOARD_ALARM_CLEARED } from '../../core/events/events.js'

export const FOREIGN_DIVERGENCE = 'foreign-divergence'

const ALARM_KEY_PREFIX = `${BOARD_ALARM}:${FOREIGN_DIVERGENCE}:`

export type DivergenceAlarms = Pick<ReviewReadings, 'append' | 'alarmsKeyed' | 'alarmsCleared'>

const DIVERGENT_ROW = /^[^:]+: (\w+) /
const ONE_SIDED_ROW = /: (live only|replay only)$/
const QUOTED_VALUE = /"(?:[^"\\]|\\.)*"/g
const DIFFERING_FIELD = /[:;] (\w+) live (?=[^;]*, replay )/g

function causeOf(line: string): string {
  const table = DIVERGENT_ROW.exec(line)?.[1]
  if (table === undefined)
    return line
  const side = ONE_SIDED_ROW.exec(line)?.[1]
  if (side !== undefined)
    return `${table} ${side}`
  const fields = Array.from(line.replaceAll(QUOTED_VALUE, '""').matchAll(DIFFERING_FIELD), match => match[1])
  return fields.length === 0 ? line : `${table} differs in ${fields.join(', ')}`
}

function detailOf(cause: string, lines: readonly string[]): string {
  return lines.length === 1 ? lines[0]! : `${cause}: ${lines.length} rows, the first: ${lines[0]!}`
}

function linesByCause(foreign: readonly string[]): Map<string, string[]> {
  const causes = new Map<string, string[]>()
  for (const line of foreign) {
    const cause = causeOf(line)
    causes.set(cause, [...causes.get(cause) ?? [], line])
  }
  return causes
}

function digestOf(cause: string): string {
  return createHash('sha256').update(cause).digest('hex').slice(0, 16)
}

function clearedCount(alarms: DivergenceAlarms, digest: string): number {
  return alarms.alarmsCleared().filter(cleared => cleared.data?.digest === digest).length
}

interface ActiveAlarm {
  id: number
  dedupe_key: string
  digest: string
}

function activeAlarms(alarms: DivergenceAlarms): ActiveAlarm[] {
  const cleared = new Set(alarms.alarmsCleared().map(clearing => clearing.data?.alarm))
  return alarms.alarmsKeyed(ALARM_KEY_PREFIX)
    .filter(alarm => !cleared.has(alarm.dedupe_key))
    .map(alarm => ({ id: alarm.id, dedupe_key: alarm.dedupe_key, digest: alarm.data?.digest as string }))
}

export function recordForeignDivergences(alarms: DivergenceAlarms, actor: string, ts: string, foreign: string[]): void {
  const current = new Map(Array.from(linesByCause(foreign), ([cause, lines]) => [digestOf(cause), detailOf(cause, lines)]))
  const active = activeAlarms(alarms)
  for (const alarm of active.filter(each => !current.has(each.digest)))
    alarms.append({ ts, type: BOARD_ALARM_CLEARED, actor, cardId: null, pr: null, head: null, dedupeKey: `${BOARD_ALARM_CLEARED}:${alarm.dedupe_key}`, payload: { reason: FOREIGN_DIVERGENCE, digest: alarm.digest, alarm: alarm.dedupe_key }, legacy: false })
  for (const [digest, detail] of current) {
    const dedupeKey = `${ALARM_KEY_PREFIX}${digest}:${clearedCount(alarms, digest)}`
    alarms.append({ ts, type: BOARD_ALARM, actor, cardId: null, pr: null, head: null, dedupeKey, payload: { reason: FOREIGN_DIVERGENCE, digest, detail }, legacy: false })
  }
}
