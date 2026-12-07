import type { SeedEvent } from '../../../tests/board/bus-fixture.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { writeBus } from '../../../tests/board/bus-fixture.js'
import { busPanelRow } from '../../core/events-query.js'
import { BUS_PULSE, CARD_RELEASED, MERGE_DONE, PR_CLOSED, PR_OBSERVED, PROCESS_HEARTBEAT } from '../../core/events.js'

const NOW = new Date('2026-11-17T08:00:00.000Z')
const CARD = 2663
const OTHER = 2664
const ALARM = 'board.alarm'
const CLEARED = 'board.alarm.cleared'
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function secondsAgo(seconds: number): string {
  return new Date(NOW.getTime() - seconds * 1_000).toISOString()
}

function event(seconds: number, type: string, card: number | null, payload: Record<string, unknown> = {}, extra: Partial<SeedEvent> = {}): SeedEvent {
  return { ts: secondsAgo(seconds), type, card, payload: JSON.stringify(payload), ...extra }
}

function alarm(seconds: number, card: number, key: string): SeedEvent {
  return event(seconds, ALARM, card, { reason: 'dead-end', state: 'in_review' }, { dedupe: key })
}

function observed(seconds: number, card: number, head: string): SeedEvent {
  return event(seconds, PR_OBSERVED, card, { head }, { pr: 900, head })
}

function shownAlarm(events: SeedEvent[]): { card: number } | null {
  const root = mkdtempSync(path.join(tmpdir(), 'board-alarm-moves-on-'))
  roots.push(root)
  const busPath = path.join(root, 'bus.db')
  writeBus(busPath, { events })
  const db = new DatabaseSync(busPath)
  try {
    const row = busPanelRow(db, { since: secondsAgo(1800), mark: 'cards', pulse: BUS_PULSE, quiet: [], recent: 5, heartbeat: PROCESS_HEARTBEAT, alarm: ALARM, cleared: CLEARED })
    return row.alarm === null ? null : JSON.parse(row.alarm) as { card: number }
  }
  finally {
    db.close()
  }
}

describe('a board alarm lives only while its card stays where it was alarmed', () => {
  it('an alarm on a card merged after it is not shown on the board', () => {
    expect(shownAlarm([alarm(300, CARD, 'alarm:a'), event(100, PR_CLOSED, CARD, { merged: true }, { pr: 900 })])).toBeNull()
    expect(shownAlarm([alarm(300, CARD, 'alarm:a'), event(100, MERGE_DONE, CARD, {}, { pr: 900 })])).toBeNull()
  })

  it('an alarm on a card that has not moved stays on the board', () => {
    expect(shownAlarm([observed(400, CARD, 'a'.repeat(40)), alarm(300, CARD, 'alarm:a'), observed(100, CARD, 'a'.repeat(40)), event(50, PR_CLOSED, CARD, { merged: false }, { pr: 900 })])).toEqual(expect.objectContaining({ card: CARD }))
  })

  it('an alarm on a card released after it is not shown', () => {
    expect(shownAlarm([alarm(300, CARD, 'alarm:a'), event(100, CARD_RELEASED, CARD)])).toBeNull()
  })

  it('an alarm on a card whose pull request got a new head after it is not shown', () => {
    expect(shownAlarm([observed(400, CARD, 'a'.repeat(40)), alarm(300, CARD, 'alarm:a'), observed(100, CARD, 'b'.repeat(40))])).toBeNull()
  })

  it('a merge before the alarm does not clear it', () => {
    expect(shownAlarm([event(400, MERGE_DONE, CARD, {}, { pr: 900 }), alarm(300, CARD, 'alarm:a')])).toEqual(expect.objectContaining({ card: CARD }))
  })

  it('another card moving on does not clear the alarm, and a moved-on newer alarm yields to the older open one', () => {
    expect(shownAlarm([alarm(300, CARD, 'alarm:a'), event(100, MERGE_DONE, OTHER, {}, { pr: 901 })])).toEqual(expect.objectContaining({ card: CARD }))
    expect(shownAlarm([alarm(400, OTHER, 'alarm:b'), alarm(300, CARD, 'alarm:a'), event(100, MERGE_DONE, CARD, {}, { pr: 900 })])).toEqual(expect.objectContaining({ card: OTHER }))
  })
})
