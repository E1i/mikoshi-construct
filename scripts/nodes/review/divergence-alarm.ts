import type { ReviewReadings } from '../../core/repositories/review-repository.js'
import { createHash } from 'node:crypto'
import { BOARD_ALARM, BOARD_ALARM_CLEARED } from '../../core/events.js'

export const FOREIGN_DIVERGENCE = 'foreign-divergence'

const ALARM_KEY_PREFIX = `${BOARD_ALARM}:${FOREIGN_DIVERGENCE}:`

export type DivergenceAlarms = Pick<ReviewReadings, 'append' | 'alarmsKeyed' | 'alarmsCleared'>

function digestOf(line: string): string {
  return createHash('sha256').update(line).digest('hex').slice(0, 16)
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
  const current = new Map(foreign.map(line => [digestOf(line), line]))
  const active = activeAlarms(alarms)
  for (const alarm of active.filter(each => !current.has(each.digest)))
    alarms.append({ ts, type: BOARD_ALARM_CLEARED, actor, cardId: null, pr: null, head: null, dedupeKey: `${BOARD_ALARM_CLEARED}:${alarm.dedupe_key}`, payload: { reason: FOREIGN_DIVERGENCE, digest: alarm.digest, alarm: alarm.dedupe_key }, legacy: false })
  for (const [digest, line] of current) {
    const dedupeKey = `${ALARM_KEY_PREFIX}${digest}:${clearedCount(alarms, digest)}`
    alarms.append({ ts, type: BOARD_ALARM, actor, cardId: null, pr: null, head: null, dedupeKey, payload: { reason: FOREIGN_DIVERGENCE, digest, detail: line }, legacy: false })
  }
}
