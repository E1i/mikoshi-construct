import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { BUS_CONTRACT } from '../../core/bus-adapter.js'
import { appendCardEvent } from '../../core/card/card-bodies.js'
import { openBus } from '../../core/db.js'
import { CARD_ADMITTED } from '../../core/events/events.js'

const INTAKE_ACTOR = 'worker:intake:test'
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function freshBus(): ReturnType<typeof openBus> {
  const root = mkdtempSync(path.join(tmpdir(), 'slice-parent-at-admission-'))
  roots.push(root)
  return openBus(path.join(root, 'bus.db'))
}

function admittedParents(db: ReturnType<typeof openBus>): [number, unknown][] {
  return (db.prepare('SELECT card_id, payload FROM events WHERE type = ? ORDER BY id').all(CARD_ADMITTED) as { card_id: number, payload: string }[])
    .map(row => [Number(row.card_id), (JSON.parse(row.payload) as Record<string, unknown>).parent ?? null])
}

describe('appendCardEvent writes the slice parent on card.admitted', () => {
  it('admitting a slice whose name and part another card carries writes no parent and says so', () => {
    const db = freshBus()
    const said: string[] = []
    try {
      for (const id of [90, 91])
        appendCardEvent(BUS_CONTRACT, db, INTAKE_ACTOR, { type: CARD_ADMITTED, cardId: id, ts: '2026-11-17T09:00:00.000Z', dedupeKey: `${CARD_ADMITTED}:${id}`, payload: { card: `#${id} twice-slice-1 [implement/runner/S/cheap/owner]` } }, line => said.push(line))
      expect(admittedParents(db)).toEqual([[90, { card: 90, part: 1, of: 1 }], [91, null]])
      expect(said).toEqual(['#91: another card carries the same slice name and part; admitted without a parent'])
    }
    finally {
      db.close()
    }
  })

  it('re-admitting a slice the bus already holds writes its parent again, not counting its own earlier line as a sibling', () => {
    const db = freshBus()
    const said: string[] = []
    try {
      const line = (id: number, part: number): string => `#${id} again-slice-${part} [implement/runner/S/cheap/owner]`
      appendCardEvent(BUS_CONTRACT, db, INTAKE_ACTOR, { type: CARD_ADMITTED, cardId: 90, ts: '2026-11-17T09:00:00.000Z', dedupeKey: `${CARD_ADMITTED}:90`, payload: { card: line(90, 1) } }, entry => said.push(entry))
      appendCardEvent(BUS_CONTRACT, db, INTAKE_ACTOR, { type: CARD_ADMITTED, cardId: 91, ts: '2026-11-17T09:01:00.000Z', dedupeKey: `${CARD_ADMITTED}:91`, payload: { card: line(91, 2) } }, entry => said.push(entry))
      appendCardEvent(BUS_CONTRACT, db, INTAKE_ACTOR, { type: CARD_ADMITTED, cardId: 91, ts: '2026-11-17T09:02:00.000Z', dedupeKey: `${CARD_ADMITTED}:91:amend`, payload: { card: line(91, 2) } }, entry => said.push(entry))
      expect(admittedParents(db)).toEqual([
        [90, { card: 90, part: 1, of: 1 }],
        [91, { card: 90, part: 2, of: 2 }],
        [91, { card: 90, part: 2, of: 2 }],
      ])
      expect(said).toEqual([])
    }
    finally {
      db.close()
    }
  })

  it('a parent the cut already wrote stands over the one the card lines would derive', () => {
    const db = freshBus()
    try {
      const cut = { card: 94, part: 1, of: 2 }
      appendCardEvent(BUS_CONTRACT, db, INTAKE_ACTOR, { type: CARD_ADMITTED, cardId: 95, ts: '2026-11-17T09:00:00.000Z', dedupeKey: `${CARD_ADMITTED}:95`, payload: { card: '#95 cut-slice-1 [implement/runner/S/cheap/owner]', parent: cut } }, () => {})
      expect(admittedParents(db)).toEqual([[95, cut]])
    }
    finally {
      db.close()
    }
  })
})
