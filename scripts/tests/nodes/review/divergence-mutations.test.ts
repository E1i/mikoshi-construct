/* eslint-disable test/prefer-lowercase-title */
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BOARD_ALARM, BOARD_ALARM_CLEARED } from '../../../core/events/events.js'
import { Rejection } from '../../../core/events/stored-event.js'
import { FOREIGN_DIVERGENCE, recordForeignDivergences } from '../../../nodes/review/divergence-alarm.js'
import { busOnFakeStore } from '../../bus/bus-fake.js'
import { eventsOf } from '../../bus/merge-bench.js'
import { reviewReadingsOnTheFake } from '../../bus/review-detection.js'

const { openBus } = busOnFakeStore(DatabaseSync, Rejection)

const ACTOR = 'worker:review:node-1'
const TS = '2026-12-26T11:00:00.000Z'
const LINE = 'replay byte-diff: decisions D-1: replay only'
const CAUSE = 'decisions replay only'
const SHA_OF_THE_CAUSE = createHash('sha256').update(CAUSE).digest('hex')

let db: DatabaseSync

beforeEach(() => {
  db = openBus(':memory:')
})

afterEach(() => {
  db.close()
})

function record(...foreign: string[]): void {
  recordForeignDivergences(reviewReadingsOnTheFake(db), ACTOR, TS, foreign)
}

function raised(): unknown[] {
  return eventsOf(db, BOARD_ALARM).map(alarm => alarm.detail)
}

function digestRaised(): string {
  record(LINE)
  return String(eventsOf(db, BOARD_ALARM)[0]!.digest)
}

function legacyOf(type: string): unknown[] {
  return db.prepare('SELECT legacy FROM events WHERE type = ?').all(type).map(row => row.legacy)
}

describe('the foreign divergence alarms, mutation by mutation', () => {
  it('M10: two rows of one table that are live only raise one alarm', () => {
    const rows = ['replay byte-diff: owner_waits Q1: live only', 'replay byte-diff: owner_waits Q2: live only']
    record(...rows)
    expect(raised()).toEqual([`owner_waits live only: 2 rows, the first: ${rows[0]}`])
  })

  it('M11: two rows of one table that are replay only raise one alarm', () => {
    const rows = ['replay byte-diff: owner_waits Q1: replay only', 'replay byte-diff: owner_waits Q2: replay only']
    record(...rows)
    expect(raised()).toEqual([`owner_waits replay only: 2 rows, the first: ${rows[0]}`])
  })

  it('M12: two one-sided lines that name no table keep an alarm each', () => {
    const lines = ['replay byte-diff: owner-waits Q1: live only', 'replay byte-diff: owner-waits Q2: live only']
    record(...lines)
    expect(raised()).toEqual(lines)
  })

  it('M13: the rows of one table are told apart by the side they are on, one alarm a side', () => {
    const live = ['replay byte-diff: decisions D-1: live only', 'replay byte-diff: decisions D-2: live only']
    const replay = ['replay byte-diff: decisions D-3: replay only', 'replay byte-diff: decisions D-4: replay only']
    record(...live, ...replay)
    expect(raised()).toEqual([`decisions live only: 2 rows, the first: ${live[0]}`, `decisions replay only: 2 rows, the first: ${replay[0]}`])
  })

  it('M14: a one-sided alarm stays open while another row of its table is on the same side', () => {
    record('replay byte-diff: decisions D-1: live only')
    record('replay byte-diff: decisions D-2: live only')
    expect(raised()).toEqual(['replay byte-diff: decisions D-1: live only'])
    expect(eventsOf(db, BOARD_ALARM_CLEARED)).toEqual([])
  })

  it('M15: two rows of one table that name no differing field keep an alarm each', () => {
    const lines = ['replay byte-diff: decisions D-1: unreadable', 'replay byte-diff: decisions D-2: unreadable']
    record(...lines)
    expect(raised()).toEqual(lines)
  })

  it('M16: the digest an alarm is known by is short, not the whole sha', () => {
    expect(digestRaised()).toMatch(/^[0-9a-f]{16}$/)
  })

  it('M17: the digest of an alarm begins where the sha of its cause begins', () => {
    const digest = digestRaised()
    expect(digest.slice(0, 8)).toBe(SHA_OF_THE_CAUSE.slice(0, 8))
  })

  it('M18: an alarm is stored under the key its earlier records carry, of sixteen digits and the count of its clearings', () => {
    record(LINE)
    expect(db.prepare('SELECT dedupe_key FROM events WHERE type = ?').all(BOARD_ALARM).map(row => row.dedupe_key)).toEqual([`${BOARD_ALARM}:${FOREIGN_DIVERGENCE}:${SHA_OF_THE_CAUSE.slice(0, 16)}:0`])
  })

  it('M20: the end of an alarm is a live record of the bus, not a legacy one', () => {
    record(LINE)
    record()
    expect(legacyOf(BOARD_ALARM_CLEARED)).toEqual([0])
  })

  it('M21: an alarm is a live record of the bus, not a legacy one', () => {
    record(LINE)
    expect(legacyOf(BOARD_ALARM)).toEqual([0])
  })
})
