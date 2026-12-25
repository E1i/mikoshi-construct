import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { mutationJudgedLine } from '../../../src/commands/mutate/journal.js'
import { ghostJournalOf } from '../../cli/check-catalog.js'
import { busMutationJudged } from '../../cli/mutate.js'
import { intakeOpenedBy } from '../../core/repositories/intake-repository.js'
import { Rejection } from '../../core/stored-event.js'
import { busOnFakeStore, decisionRequestsOnFakeStore } from './bus-fake.js'
import { BUS_CONTRACT, LAUNCH_BUS } from './merge-bench.js'

const { openBus } = busOnFakeStore(DatabaseSync, Rejection)
const { inTransaction } = decisionRequestsOnFakeStore(Rejection)
const { ghostLinesText, openReadOnly } = BUS_CONTRACT
const { legacyHistory } = LAUNCH_BUS

function busHistory(busPath: string): ReturnType<typeof legacyHistory> {
  const db = openReadOnly(busPath)
  try {
    return legacyHistory(db)
  }
  finally {
    db.close()
  }
}

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

describe('pnpm mutate judge --card records its verdict in the bus', () => {
  it('records a mutation-judged ghost line for the card and names the bus it wrote to', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'bus-mutate-'))
    roots.push(root)
    const bus = path.join(root, 'bus.db')
    const line = mutationJudgedLine({ card: '616', id: 'M1', outcome: 'named-red', matched: true }, new Date('2026-10-22T10:00:00.000Z'))

    expect(busMutationJudged(intakeOpenedBy({ ...BUS_CONTRACT, inTransaction }), bus)(line)).toBe(bus)

    const db = openBus(bus)
    try {
      expect(ghostJournalOf(bus, { busHistory, ghostLinesText })).toBe(`${JSON.stringify(line)}\n`)
      expect(db.prepare('SELECT card_id FROM events WHERE type = \'ghost.line\'').all()).toEqual([{ card_id: 616 }])
    }
    finally {
      db.close()
    }
  })
})
