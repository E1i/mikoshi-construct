import type { BusEventRow } from '../../core/bus-contract.js'
import type { CardEventReader } from '../../supervisor/readmission.js'
import { describe, expect, it } from 'vitest'
import { CARD_ADMITTED } from '../../core/events.js'
import { replacingAdmission } from '../../nodes/launch/fenced-session.js'

const CARD = 2326
const FIRST = `${CARD_ADMITTED}:${CARD}:80b41c376e5b:2026-11-26T14:58:55Z`
const SECOND = `${CARD_ADMITTED}:${CARD}:9e4696a27c74:2026-12-05T09:12:40Z`

function admittedBy(dedupeKey: string, data: Record<string, unknown> = { lane: 'lane-a' }): BusEventRow {
  return { dedupe_key: dedupeKey, data } as unknown as BusEventRow
}

function readerOf(rows: readonly BusEventRow[]): CardEventReader {
  return { events: query => query.types?.includes(CARD_ADMITTED) === true && query.card === CARD ? rows : [] }
}

describe('a re-admit withdraws the launch task of the earlier admit generation', () => {
  it('a re-admit withdraws the launch task of the earlier admit generation', () => {
    expect(replacingAdmission(readerOf([admittedBy(FIRST), admittedBy(SECOND)]), CARD, FIRST)).toBe(SECOND)
    expect(replacingAdmission(readerOf([admittedBy(FIRST), admittedBy(SECOND)]), CARD, `${FIRST}:decision-7`)).toBe(SECOND)
  })

  it('the task of the current admission stays', () => {
    expect(replacingAdmission(readerOf([admittedBy(FIRST), admittedBy(SECOND)]), CARD, SECOND)).toBeNull()
    expect(replacingAdmission(readerOf([admittedBy(FIRST)]), CARD, FIRST)).toBeNull()
  })

  it('a task of no recorded admission, or with no generation, is not judged by admission', () => {
    expect(replacingAdmission(readerOf([admittedBy(FIRST), admittedBy(SECOND)]), CARD, 'decision-9')).toBeNull()
    expect(replacingAdmission(readerOf([admittedBy(FIRST), admittedBy(SECOND)]), CARD, undefined)).toBeNull()
    expect(replacingAdmission(readerOf([]), CARD, FIRST)).toBeNull()
  })

  it('an admission named in the payload wins over the dedupe key of its event', () => {
    const rows = [admittedBy('a', { admission: 'admission-2326-80b41c376e5b' }), admittedBy('b', { admission: 'admission-2326-9e4696a27c74' })]
    expect(replacingAdmission(readerOf(rows), CARD, 'admission-2326-80b41c376e5b')).toBe('admission-2326-9e4696a27c74')
  })
})
