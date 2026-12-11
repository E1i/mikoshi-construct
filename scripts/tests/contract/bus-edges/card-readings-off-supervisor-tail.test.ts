import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const CARD_READINGS = 'scripts/core/card-readings.ts'
const DERIVE_QUEUES = 'scripts/supervisor/derive-queues.ts'
const CHANGESET = '.changeset/card-readings-off-supervisor.md'
const WAIT_EVENTS_READER = /\bopenWaitEventsByCard\b|\bOPEN_WAITS_OF_CARDS\b/
const STANDING_STOP_COPY = /\bfunction\s+standingStopIdOf\b/
const NO_NEW_SQL_CLAIM = /no new SQL literal reads a bus table/i

function textOf(file: string): string {
  return readFileSync(path.join(ROOT, file), 'utf8')
}

describe('the tail of card-readings off the supervisor', () => {
  it('card-readings holds no reader of open-wait openings by card, which has no caller', () => {
    expect(existsSync(path.join(ROOT, CARD_READINGS)) ? textOf(CARD_READINGS) : '').not.toMatch(WAIT_EVENTS_READER)
  })

  it('derive-queues defines no copy of the standing stop of a card', () => {
    expect(textOf(DERIVE_QUEUES)).not.toMatch(STANDING_STOP_COPY)
  })

  it('the changeset does not claim that no new SQL literal reads a bus table', () => {
    expect(existsSync(path.join(ROOT, CHANGESET)) ? textOf(CHANGESET) : '').not.toMatch(NO_NEW_SQL_CLAIM)
  })
})
