import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { ownerMergeLine, ownerOptionForm } from '../../core/command-registry/owner-commands.js'
import { BOARD_ALARM, BOARD_ALARM_CLEARED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { recordForeignDivergences } from '../../nodes/review/divergence-alarm.js'
import { busOnFakeStore, openOwnerWaitOnFakeStore } from './bus-fake.js'
import { cardBusOnTheFake, projectionsOnTheFake } from './merge-bench.js'
import { reviewReadingsOnTheFake } from './review-detection.js'

const { openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const openOwnerWait = openOwnerWaitOnFakeStore(Rejection)

const ACTOR = 'worker:review:node-1'
const TS = '2026-12-26T11:00:00.000Z'
const ROWS = 50

function payloads(db: DatabaseSync, type: string): Record<string, unknown>[] {
  return db.prepare('SELECT payload FROM events WHERE type = ? ORDER BY id').all(type).map(row => JSON.parse(String(row.payload)) as Record<string, unknown>)
}

function alarmsAfter(...rounds: string[][]): { raised: unknown[], cleared: number } {
  const db = openBus(':memory:')
  try {
    for (const foreign of rounds)
      recordForeignDivergences(reviewReadingsOnTheFake(db), ACTOR, TS, foreign)
    return { raised: payloads(db, BOARD_ALARM).map(payload => payload.detail), cleared: payloads(db, BOARD_ALARM_CLEARED).length }
  }
  finally {
    db.close()
  }
}

function rewordedWaits(count: number): string[] {
  return Array.from({ length: count }, (_, at) => `replay byte-diff: owner_waits Q${at + 1}: command live "old; state live ${at}, replay \\"x\\"", replay "new ${at}"`)
}

describe('one cause gives one alarm', () => {
  it('an owner wait stores only the command that was asked and shows the answer command of today', () => {
    const db = openBus(':memory:')
    const asked = 'pnpm release:verify'
    const decision = openOwnerWait(db, TS, 'policy', { need: 'decision', text: 'which path?', card: 1, pr: 10 })
    const merge = openOwnerWait(db, TS, 'policy', { need: 'merge', text: 'the owner merges', card: 2, pr: 20 })
    const command = openOwnerWait(db, TS, 'policy', { need: 'command', text: 'run the check', command: asked, card: 3 })
    reduce(db, 'pending', projectionsOnTheFake())

    expect(db.prepare('SELECT id, command FROM owner_waits ORDER BY id').all().map(row => [row.id, row.command])).toEqual([[decision, null], [merge, null], [command, asked]])
    expect(cardBusOnTheFake(db).openOwnerWaits().map(wait => [wait.id, wait.command])).toEqual([[decision, ownerOptionForm(decision)], [merge, ownerMergeLine(20)], [command, ownerOptionForm(command)]])
    db.close()
  })

  it('fifty rows that differ by one cause raise one foreign-divergence alarm', () => {
    const rows = rewordedWaits(ROWS)
    expect(alarmsAfter(rows)).toEqual({ raised: [`owner_waits differs in command: ${ROWS} rows, the first: ${rows[0]}`], cleared: 0 })
  })

  it('a changed number of rows makes no new alarm, and the alarm ends with its last row', () => {
    const rounds = [rewordedWaits(ROWS), rewordedWaits(ROWS - 1), rewordedWaits(1)]
    expect(alarmsAfter(...rounds)).toMatchObject({ raised: [expect.any(String)], cleared: 0 })
    expect(alarmsAfter(...rounds, [])).toMatchObject({ raised: [expect.any(String)], cleared: 1 })
    expect(alarmsAfter(...rounds, [], rewordedWaits(2)).raised).toHaveLength(2)
  })

  it('rows that differ by different causes keep an alarm each, and one row keeps its line word for word', () => {
    const lines = [
      'replay byte-diff: owner_waits Q1: live only',
      'replay byte-diff: owner_waits Q2: replay only',
      'replay byte-diff: decisions D-1: replay only',
      'replay byte-diff: owner_waits Q3: command live "a", replay "b"',
      'replay byte-diff: owner_waits Q4: state live "open", replay "closed"',
      'replay byte-diff: owner_waits Q5: command live "a", replay null; state live "open", replay "closed"',
      'replay byte-diff: plan_items p1, i1: pr live 7, replay absent',
      'a line of no known form',
    ]
    expect(alarmsAfter(lines)).toEqual({ raised: lines, cleared: 0 })
  })
})
